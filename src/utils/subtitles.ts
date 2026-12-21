import type {
  TranscriptCue,
  YouTubeTranscriptTrack,
} from '../types/qda';
import { decodeHtmlEntities } from './htmlToMarkdown';

export interface YouTubeCaptionTrackRaw extends YouTubeTranscriptTrack {
  baseUrl: string;
}

function cleanCueText(raw: string): string {
  const withLineBreaks = raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(withLineBreaks)
    .replace(/\u200b/g, '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCues(rawCues: Array<{ startTime: number; endTime: number; text: string }>): TranscriptCue[] {
  const filtered = rawCues
    .map((c) => ({
      startTime: Number.isFinite(c.startTime) ? Math.max(0, c.startTime) : 0,
      endTime: Number.isFinite(c.endTime) ? Math.max(0, c.endTime) : 0,
      text: cleanCueText(c.text),
    }))
    .filter((c) => c.text.length > 0)
    .sort((a, b) => a.startTime - b.startTime);

  return filtered.map((c, idx) => {
    const nextStart = filtered[idx + 1]?.startTime;
    let end = c.endTime;
    if (end <= c.startTime) {
      end = nextStart && nextStart > c.startTime ? nextStart : c.startTime + 3;
    } else if (nextStart && nextStart > c.startTime && end > nextStart) {
      // Prevent overlapping rolling ASR cues from fighting over the active highlight
      end = nextStart;
    }
    return {
      id: `cue-${idx}-${Math.round(c.startTime * 100)}`,
      startTime: Number(c.startTime.toFixed(2)),
      endTime: Number(end.toFixed(2)),
      text: c.text,
    };
  });
}

function parseSubtitleTimestamp(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 2) {
    const mins = Number.parseFloat(parts[0]);
    const secs = Number.parseFloat(parts[1]);
    if (Number.isFinite(mins) && Number.isFinite(secs)) {
      return mins * 60 + secs;
    }
  } else if (parts.length === 3) {
    const hours = Number.parseFloat(parts[0]);
    const mins = Number.parseFloat(parts[1]);
    const secs = Number.parseFloat(parts[2]);
    if (Number.isFinite(hours) && Number.isFinite(mins) && Number.isFinite(secs)) {
      return hours * 3600 + mins * 60 + secs;
    }
  }
  return null;
}

/**
 * Parses SRT or WebVTT subtitle files into normalized TranscriptCue[].
 */
export function parseSrtOrVtt(raw: string): TranscriptCue[] {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: Array<{ startTime: number; endTime: number; text: string }> = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    if (lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE') || lines[0].startsWith('STYLE')) {
      continue;
    }

    const timingIdx = lines.findIndex((line) => line.includes('-->'));
    if (timingIdx === -1) continue;

    const timingMatch = lines[timingIdx].match(
      /(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})/
    );
    if (!timingMatch) continue;

    const startTime = parseSubtitleTimestamp(timingMatch[1]);
    const endTime = parseSubtitleTimestamp(timingMatch[2]);
    if (startTime === null || endTime === null) continue;

    const textLines = lines.slice(timingIdx + 1);
    const text = textLines.join(' ');
    if (text.trim()) {
      cues.push({ startTime, endTime, text });
    }
  }

  return normalizeCues(cues);
}

const YOUTUBE_NOISE_LINES = new Set([
  'transcripción',
  'transcripcion',
  'transcript',
  'mostrar transcripción',
  'show transcript',
  'en este video',
  'in this video',
  'buscar en el video',
  'search in video',
  'seguir transcripción',
  'toggle timestamps',
  'ocultar marcas de tiempo',
  'mostrar marcas de tiempo',
]);

function parseShortOrLongTimestamp(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 2) {
    const mins = Number.parseInt(parts[0], 10);
    const secs = Number.parseFloat(parts[1]);
    if (Number.isFinite(mins) && Number.isFinite(secs) && secs >= 0 && secs < 60) {
      return mins * 60 + secs;
    }
  } else if (parts.length === 3) {
    const hours = Number.parseInt(parts[0], 10);
    const mins = Number.parseInt(parts[1], 10);
    const secs = Number.parseFloat(parts[2]);
    if (
      Number.isFinite(hours) &&
      Number.isFinite(mins) &&
      Number.isFinite(secs) &&
      mins >= 0 &&
      mins < 60 &&
      secs >= 0 &&
      secs < 60
    ) {
      return hours * 3600 + mins * 60 + secs;
    }
  }
  return null;
}

function stripAccessibilityDurationPrefix(text: string): string {
  // YouTube's "Show transcript" panel concatenates a screen-reader duration label right after
  // the timestamp (e.g. "0:18" + "18 segundos" + "texto" or "1:05" + "1 minuto, 5 segundos" + "texto").
  const durationPrefixRe =
    /^\d+\s*(?:horas?|hours?)(?:[,\s]+(?:y\s+|and\s+)?\d+\s*(?:minutos?|minutes?))?(?:[,\s]+(?:y\s+|and\s+)?\d+\s*(?:segundos?|seconds?))?\s*|^\d+\s*(?:minutos?|minutes?)(?:[,\s]+(?:y\s+|and\s+)?\d+\s*(?:segundos?|seconds?))?\s*|^\d+\s*(?:segundos?|seconds?)\s*/i;

  let cleaned = text.trimStart();
  const match = cleaned.match(durationPrefixRe);
  if (match && match[0]) {
    cleaned = cleaned.slice(match[0].length);
  }
  return cleaned.trim();
}

/**
 * Parses transcripts copied directly from YouTube's "Show transcript" / "Mostrar transcripción" panel,
 * supporting two-line (`0:04\nTexto...`), same-line (`0:04 Texto...`, `[0:04] Texto...`),
 * and YouTube's glued accessibility format (`0:1818 segundosTexto...`).
 */
export function parseCopiedYouTubeTranscript(raw: string): TranscriptCue[] {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n').map((l) => l.trim());
  const cues: Array<{ startTime: number; endTime: number; text: string }> = [];

  const standaloneTsRe = /^[\[(]?(\d{1,2}:[0-5]\d(?::[0-5]\d)?)[\])]?$/;
  // Matches `0:18 texto`, `[0:18] texto`, `0:18 - texto`, AND glued `0:1818 segundostexto`
  const leadingTsRe = /^[\[(]?(\d{1,2}:[0-5]\d(?::[0-5]\d)?)[\])]?(?:[\s\-–—:]+(.+)|(\d+\s*(?:horas?|hours?|minutos?|minutes?|segundos?|seconds?).*))$/i;

  let currentStart: number | null = null;
  let buffer: string[] = [];

  const flushCurrent = () => {
    if (currentStart === null) return;
    const joined = buffer.join(' ').replace(/\s+/g, ' ').trim();
    if (joined && !YOUTUBE_NOISE_LINES.has(joined.toLowerCase())) {
      cues.push({
        startTime: currentStart,
        endTime: 0, // resolved cleanly by normalizeCues using nextStart
        text: joined,
      });
    }
    currentStart = null;
    buffer = [];
  };

  for (const line of lines) {
    if (!line) continue;
    if (YOUTUBE_NOISE_LINES.has(line.toLowerCase())) continue;

    const standaloneMatch = line.match(standaloneTsRe);
    if (standaloneMatch) {
      const ts = parseShortOrLongTimestamp(standaloneMatch[1]);
      if (ts !== null) {
        flushCurrent();
        currentStart = ts;
        continue;
      }
    }

    const leadingMatch = line.match(leadingTsRe);
    if (leadingMatch) {
      const ts = parseShortOrLongTimestamp(leadingMatch[1]);
      if (ts !== null) {
        flushCurrent();
        currentStart = ts;
        const rawRest = (leadingMatch[2] ?? leadingMatch[3] ?? '').trim();
        const cleanedRest = stripAccessibilityDurationPrefix(rawRest);
        if (cleanedRest) {
          buffer.push(cleanedRest);
        }
        continue;
      }
    }

    if (currentStart !== null) {
      const cleanedLine = stripAccessibilityDurationPrefix(line);
      if (cleanedLine) {
        buffer.push(cleanedLine);
      }
    }
  }
  flushCurrent();

  return normalizeCues(cues);
}

/**
 * Universal parser for imported subtitle files or pasted transcripts (.SRT, .VTT, or YouTube copy-paste).
 */
export function parseTranscriptText(raw: string): TranscriptCue[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.includes('-->')) {
    const srtCues = parseSrtOrVtt(trimmed);
    if (srtCues.length > 0) return srtCues;
  }
  return parseCopiedYouTubeTranscript(trimmed);
}

/**
 * Parses YouTube caption payloads in json3, timedtext v3 XML (<p t d>), or classic XML (<text start dur>).
 */
export function parseYouTubeCaptionBody(raw: string): TranscriptCue[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // 1. json3 format
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed) as {
        events?: Array<{
          tStartMs?: number;
          dDurationMs?: number;
          segs?: Array<{ utf8?: string }>;
        }>;
      };
      if (Array.isArray(data.events)) {
        const cues: Array<{ startTime: number; endTime: number; text: string }> = [];
        for (const ev of data.events) {
          if (!Array.isArray(ev.segs)) continue;
          const text = ev.segs.map((s) => s.utf8 ?? '').join('');
          if (!cleanCueText(text)) continue;
          const startTime = (ev.tStartMs ?? 0) / 1000;
          const duration = (ev.dDurationMs ?? 3000) / 1000;
          cues.push({
            startTime,
            endTime: startTime + Math.max(0.5, duration),
            text,
          });
        }
        return normalizeCues(cues);
      }
    } catch {
      // Fall through to XML parsers
    }
  }

  // 2. Classic XML: <text start="1.23" dur="2.34">...</text>
  const classicCues: Array<{ startTime: number; endTime: number; text: string }> = [];
  const classicRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let match: RegExpExecArray | null;
  while ((match = classicRe.exec(trimmed)) !== null) {
    const attrs = match[1];
    const startMatch = attrs.match(/\bstart="([^"]+)"/i);
    const durMatch = attrs.match(/\bdur="([^"]+)"/i);
    if (!startMatch) continue;
    const startTime = Number.parseFloat(startMatch[1]);
    const dur = durMatch ? Number.parseFloat(durMatch[1]) : 3;
    if (!Number.isFinite(startTime)) continue;
    classicCues.push({
      startTime,
      endTime: startTime + (Number.isFinite(dur) && dur > 0 ? dur : 3),
      text: match[2],
    });
  }
  if (classicCues.length > 0) {
    return normalizeCues(classicCues);
  }

  // 3. TimedText v3 XML: <p t="1230" d="2340">...</p>
  const pCues: Array<{ startTime: number; endTime: number; text: string }> = [];
  const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  while ((match = pRe.exec(trimmed)) !== null) {
    const attrs = match[1];
    const tMatch = attrs.match(/\bt="([^"]+)"/i);
    const dMatch = attrs.match(/\bd="([^"]+)"/i);
    if (!tMatch) continue;
    const startMs = Number.parseFloat(tMatch[1]);
    const durMs = dMatch ? Number.parseFloat(dMatch[1]) : 3000;
    if (!Number.isFinite(startMs)) continue;
    pCues.push({
      startTime: startMs / 1000,
      endTime: (startMs + (Number.isFinite(durMs) && durMs > 0 ? durMs : 3000)) / 1000,
      text: match[2],
    });
  }
  if (pCues.length > 0) {
    return normalizeCues(pCues);
  }

  return parseSrtOrVtt(trimmed);
}

/**
 * Finds the index of the cue currently active at `currentTime`.
 */
export function findActiveCueIndex(cues: TranscriptCue[], currentTime: number): number {
  if (!cues.length) return -1;
  let low = 0;
  let high = cues.length - 1;
  let best = -1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    const cue = cues[mid];
    if (currentTime < cue.startTime) {
      high = mid - 1;
    } else if (currentTime >= cue.endTime) {
      best = mid;
      low = mid + 1;
    } else {
      return mid;
    }
  }

  if (best >= 0 && currentTime - cues[best].endTime <= 1.2) {
    return best;
  }
  return -1;
}

/**
 * Concatenates clean cue text overlapping [startTime, endTime].
 */
export function buildTranscriptSnippetFromRange(
  cues: TranscriptCue[],
  startTime: number,
  endTime: number
): string {
  if (!cues.length || endTime <= startTime) return '';
  const overlapping = cues.filter(
    (c) => c.endTime > startTime + 0.05 && c.startTime < endTime - 0.05
  );
  return overlapping
    .map((c) => c.text.trim())
    .filter(Boolean)
    .join(' ')
    .trim();
}

export function selectPreferredCaptionTrack(
  tracks: YouTubeCaptionTrackRaw[],
  preferredLang?: string
): YouTubeCaptionTrackRaw | undefined {
  if (!tracks.length) return undefined;

  if (preferredLang) {
    const lower = preferredLang.toLowerCase();
    const exact = tracks.find((t) => t.languageCode.toLowerCase() === lower);
    if (exact) return exact;
    const prefix = tracks.find((t) =>
      t.languageCode.toLowerCase().startsWith(lower.split('-')[0])
    );
    if (prefix) return prefix;
  }

  const manualEs = tracks.find(
    (t) => t.languageCode.toLowerCase().startsWith('es') && !t.isAutoGenerated
  );
  if (manualEs) return manualEs;

  const autoEs = tracks.find((t) =>
    t.languageCode.toLowerCase().startsWith('es')
  );
  if (autoEs) return autoEs;

  const manualEn = tracks.find(
    (t) => t.languageCode.toLowerCase().startsWith('en') && !t.isAutoGenerated
  );
  if (manualEn) return manualEn;

  const autoEn = tracks.find((t) =>
    t.languageCode.toLowerCase().startsWith('en')
  );
  if (autoEn) return autoEn;

  return tracks[0];
}
