import fs from 'node:fs/promises';
import path from 'node:path';

const pad = (n, w = 2) => String(n).padStart(w, '0');
function ts(sec, sep) {
  const ms = Math.round(sec * 1000);
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${sep}${pad(ms % 1000, 3)}`;
}
const mmss = s => `${pad(Math.floor(s / 60))}:${pad(Math.floor(s % 60))}`;
const safe = s => (s || 'lecture').replace(/[\/\\:*?"<>|]+/g, '_').trim();

/** exportSession(dir, format: 'txt'|'md'|'srt'|'vtt'|'bilingual-md') -> {filename, mime, data:string} */
export async function exportSession(dir, format = 'txt') {
  const meta = JSON.parse(await fs.readFile(path.join(dir, 'meta.json'), 'utf8').catch(() => '{}'));
  const { lines = [] } = JSON.parse(await fs.readFile(path.join(dir, 'transcript.json'), 'utf8'));
  const title = meta.title || path.basename(dir);
  const base = safe(`${meta.course ? meta.course + ' - ' : ''}${title}`);
  const star = l => (l.star ? '★ ' : '');
  let data, mime, ext;
  switch (format) {
    case 'txt':
      data = lines.map(l => `[${mmss(l.start)}] ${star(l)}${l.en}`).join('\n') + '\n';
      mime = 'text/plain'; ext = 'txt'; break;
    case 'md':
      data = `# ${title}\n\n` + (meta.course ? `*${meta.course}* · ${meta.createdAt || ''}\n\n` : '') +
        lines.map(l => `**[${mmss(l.start)}]** ${l.star ? '⭐ ' : ''}${l.en}`).join('\n\n') + '\n';
      mime = 'text/markdown'; ext = 'md'; break;
    case 'bilingual-md': case 'bilingual':
      data = `# ${title}\n\n` + (meta.course ? `*${meta.course}* · ${meta.createdAt || ''}\n\n` : '') +
        lines.map(l => `**[${mmss(l.start)}]** ${l.star ? '⭐ ' : ''}${l.en}` + (l.zh ? `\n> ${l.zh}` : '')).join('\n\n') + '\n';
      mime = 'text/markdown'; ext = 'zh-en.md'; break;
    case 'srt':
      data = lines.map((l, k) => `${k + 1}\n${ts(l.start, ',')} --> ${ts(l.end, ',')}\n${l.en}${l.zh ? '\n' + l.zh : ''}\n`).join('\n');
      mime = 'application/x-subrip'; ext = 'srt'; break;
    case 'vtt':
      data = 'WEBVTT\n\n' + lines.map(l => `${ts(l.start, '.')} --> ${ts(l.end, '.')}\n${l.en}${l.zh ? '\n' + l.zh : ''}\n`).join('\n');
      mime = 'text/vtt'; ext = 'vtt'; break;
    default: throw new Error('unknown format ' + format);
  }
  return { filename: `${base}.${ext}`, mime: mime + '; charset=utf-8', data };
}
