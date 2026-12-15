// Thin wrapper around PurrinkShelf's native module (android/app/src/main/java/com/inkshelf).
import {NativeModules} from 'react-native';
import {PluginCommAPI, PluginDocAPI, PluginFileAPI, PluginManager, PluginNoteAPI} from 'sn-plugin-lib';

export type Entry = {name: string; path: string; isDir: boolean; size: number; mtime?: number};

const N: any = NativeModules.InkShelf;

export const hasNative = () => !!N;

export async function listDir(path: string): Promise<Entry[]> {
  if (!N) return [];
  try {
    return (await N.listDir(path)) || [];
  } catch (e) {
    return [];
  }
}

export async function readText(path: string): Promise<string | null> {
  if (!N) return null;
  try {
    return await N.readText(path);
  } catch (e) {
    return null;
  }
}

export async function writeText(path: string, text: string): Promise<boolean> {
  if (!N) return false;
  try {
    return !!(await N.writeText(path, text));
  } catch (e) {
    return false;
  }
}

export async function extractEpubCover(epub: string, out: string): Promise<string | null> {
  if (!N) return null;
  try {
    return await N.extractEpubCover(epub, out);
  } catch (e) {
    return null;
  }
}

/** formats Supernote's reader opens through the plugin kit (PluginFileAPI.openFile) */
export const KIT_OPENS = /\.(pdf|epub|cbz|xps|fb2|note)$/i;

/**
 * Open a book in Supernote's reader, at the last page read.
 * First the plugin kit's own PluginFileAPI.openFile(fullPath, -1), the supported way.
 * Only if the kit can't (a format it doesn't take, a refusal, or no answer in 5 seconds)
 * the older direct hand-over to the Document app is tried.
 * Returns null on success, or an explanation.
 */
export async function openBook(path: string, how: 'reader' | 'explorer' | 'kit' = 'kit'): Promise<string | null> {
  const close = () => setTimeout(() => { PluginManager.closePluginView().catch(() => {}); }, 600);
  let why = '';
  if (how === 'kit' && KIT_OPENS.test(path)) {
    try {
      const r: any = await Promise.race([PluginFileAPI.openFile(path, -1), new Promise(res => setTimeout(() => res({success: false, timeout: true}), 5000))]);
      if (r && r.success === false) why = r.timeout ? 'The reader gave no answer.' : r.error?.message || 'The reader refused the book.';
      else { close(); return null; }
    } catch (e: any) {
      why = e?.message || String(e);
    }
  }
  if (!N) return why || 'PurrinkShelf was installed without its native part.';
  try {
    await N.openDocument(path, how === 'explorer' ? 'explorer' : 'reader');
    close();
    return null;
  } catch (e: any) {
    return [why, e?.message || String(e)].filter(Boolean).join('\n');
  }
}

export async function copyText(text: string): Promise<boolean> {
  if (!N) return false;
  try {
    return !!(await N.copyText(text));
  } catch (e) {
    return false;
  }
}

const ok = (r: any) => r && r.success !== false;

/** Is PurrinkShelf open on top of a note (so we can paste into it)? */
/** the document open behind PurrinkShelf right now (a book or a note) */
export async function currentFile(): Promise<string | null> {
  try {
    const r: any = await PluginCommAPI.getCurrentFilePath();
    const p = r?.result ?? r;
    return typeof p === 'string' && p ? p : null;
  } catch (e) {
    return null;
  }
}
export async function currentNote(): Promise<string | null> {
  try {
    const r: any = await PluginCommAPI.getCurrentFilePath();
    const p = r?.result ?? r;
    return typeof p === 'string' && /\.note$/i.test(p) ? p : null;
  } catch (e) {
    return null;
  }
}

/**
 * Paste a book into the note PurrinkShelf was opened from: its cover and/or a text box.
 * Returns null when it worked, or what went wrong.
 */
export async function pasteIntoNote(opts: {cover?: string | null; coverOut: string; text?: string}): Promise<string | null> {
  if (!(await currentNote())) return 'Open PurrinkShelf from a note (the toolbar inside a note) to paste into it. The text is on the clipboard instead.';
  try {
    if (opts.cover && N) {
      const png = await N.prepareImage(opts.cover, opts.coverOut, 600);
      if (!png) return "Couldn't read this book's cover.";
      const r: any = await PluginNoteAPI.insertImage(png);
      if (!ok(r)) return r?.error?.message || "The note didn't take the picture.";
    }
    if (opts.text) {
      let w = 1404;
      try {
        const s: any = await PluginCommAPI.getPageDisplaySize();
        w = s?.result?.width || s?.width || w;
      } catch (e) {}
      const lines = opts.text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 48)), 0);
      const r: any = await PluginNoteAPI.insertText({
        textContentFull: opts.text,
        textRect: {left: Math.round(w * 0.08), top: 180, right: Math.round(w * 0.92), bottom: 180 + Math.min(1500, lines * 52 + 40)},
        fontSize: 32,
        textAlign: 0,
        textBold: 0,
        textItalics: 0,
        textFrameWidthType: 0,
      });
      if (!ok(r)) return r?.error?.message || "The note didn't take the text.";
    }
    setTimeout(() => PluginManager.closePluginView().catch(() => {}), 300);
    return null;
  } catch (e: any) {
    return e?.message || String(e);
  }
}

export type Root = {path: string; label: string; readable: boolean};
/** SD cards etc., found with Android's storage APIs (never the plugin kit's call). */
export async function storageRoots(): Promise<{roots: Root[]; how: string}> {
  if (!N?.storageRoots) return {roots: [], how: 'no native'};
  try {
    const r = await N.storageRoots();
    return {roots: r?.roots || [], how: r?.how || ''};
  } catch (e: any) {
    return {roots: [], how: 'failed: ' + (e?.message || e)};
  }
}

/** Shrink and copy a picture (PNG out), so a chosen cover stays even if the original is deleted. */
export async function copyImage(src: string, out: string, maxSide = 900): Promise<string | null> {
  if (!N?.prepareImage) return null;
  try {
    return (await N.prepareImage(src, out, maxSide)) || null;
  } catch (e) {
    return null;
  }
}

/** Supernote's screenshot folder (where pictures for covers usually are). */
export async function screenshotDir(): Promise<string> {
  const home = '/storage/emulated/0';
  const names = (await listDir(home)).filter(e => e.isDir).map(e => e.name);
  const hit = names.find(n => /^screenshots?$/i.test(n)) || names.find(n => /^(pictures|export)$/i.test(n));
  return hit ? `${home}/${hit}` : `${home}/SCREENSHOT`;
}

/** Save a zip from {name: text} (used for the .xlsx sheet). */
export async function writeZip(path: string, entries: {[name: string]: string}): Promise<boolean> {
  if (!N?.writeZip) return false;
  try {
    return !!(await N.writeZip(path, entries));
  } catch (e) {
    return false;
  }
}
/** The text files inside a zip, or null. */
export async function readZip(path: string): Promise<{[name: string]: string} | null> {
  if (!N?.readZip) return null;
  try {
    return (await N.readZip(path)) || null;
  } catch (e) {
    return null;
  }
}

/** title/author/description/language/subjects written inside an EPUB */
export type OpfMeta = {title?: string; author?: string; description?: string; language?: string; subjects: string[]; series?: string; seriesNo?: number; rating?: number; words?: number; cjk?: number};
/** the details in an OPF file (inside an EPUB, or Calibre's metadata.opf next to a book) */
export function parseOpf(opf: string): OpfMeta {
  const un = (t: string) =>
    t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const all = (tag: string) => Array.from(opf.matchAll(new RegExp(`<dc:${tag}\\b[^>]*>([\\s\\S]*?)</dc:${tag}>`, 'gi'))).map(m => un(m[1])).filter(Boolean);
  const metaOf = (name: string) => {
    const m = opf.match(new RegExp(`<meta\\b[^>]*name="${name}"[^>]*>`, 'i'));
    return m?.[0].match(/content="([^"]*)"/i)?.[1];
  };
  const langs: {[k: string]: string} = {zh: 'Chinese', ko: 'Korean', ja: 'Japanese', en: 'English', es: 'Spanish', fr: 'French', de: 'German', id: 'Indonesian', vi: 'Vietnamese', th: 'Thai', ru: 'Russian', pt: 'Portuguese'};
  const l = (all('language')[0] || '').toLowerCase().slice(0, 2);
  const author = all('creator').filter(a => !/^(unknown|anonymous|calibre)/i.test(a))[0];
  const series = metaOf('calibre:series');
  const idx = Number(metaOf('calibre:series_index'));
  const rating = Number(metaOf('calibre:rating'));
  return {
    title: all('title')[0], author, description: all('description')[0], language: langs[l], subjects: all('subject'),
    series: series ? un(series) : undefined, seriesNo: series && idx > 0 ? idx : undefined, rating: rating > 0 ? Math.max(1, Math.min(5, Math.round(rating / 2))) : undefined,
  };
}
export async function epubMeta(path: string): Promise<OpfMeta | null> {
  if (!N?.readEpubMeta) return null;
  let opf: string | null = null;
  try {
    opf = await N.readEpubMeta(path);
  } catch (e) {}
  if (!opf) return null;
  const m = parseOpf(opf);
  try {
    if (N.epubWords) {
      const w = await N.epubWords(path);
      // words (Korean too: it has spaces); Chinese/Japanese characters are counted one by one
      if (w) {
        m.words = Math.round(Number(w.words) || 0);
        m.cjk = Math.round(Number(w.cjk) || 0);
      }
    }
  } catch (e) {}
  return m;
}
/** opens the device's file manager app; returns its name, or null when there isn't one to open */
export async function openFileManager(): Promise<string | null> {
  if (!N?.openFileManager) return null;
  try {
    return (await N.openFileManager()) || null;
  } catch (e) {
    return null;
  }
}

/** delete a paper-book listing (a .paper file PurrinkShelf made); real books are never deleted */
export async function removePaper(path: string): Promise<boolean> {
  if (!N?.removePaper || !path.endsWith('.paper')) return false;
  try {
    return !!(await N.removePaper(path));
  } catch (e) {
    return false;
  }
}

/** a chapter in an EPUB's contents: its title, how deep it sits, and where it starts (0..1 of the book's text) */
export type Chapter = {t: string; d: number; f: number; p0?: number; s?: number; o?: number}; // p0: a rough page before the reader has laid the book out; s: its file in reading order; o: text before it in that file
/** the EPUB's chapters, and the start of its first pages (for AO3's tags) */
export async function epubContents(path: string): Promise<{toc: Chapter[]; first: string; sizes: number[]} | null> {
  if (!N?.epubContents) return null;
  try {
    const s = await N.epubContents(path);
    if (!s) return null;
    const j = JSON.parse(s);
    return {toc: Array.isArray(j.toc) ? j.toc : [], first: String(j.first || ''), sizes: Array.isArray(j.sizes) ? j.sizes.map(Number) : []};
  } catch (e) {
    return null;
  }
}

/** where the reader is in the document PurrinkShelf was opened over: page (0-based) and page count */
export async function currentPage(): Promise<{page: number; pages: number} | null> {
  try {
    const a: any = await PluginCommAPI.getCurrentPageNum();
    const b: any = await PluginDocAPI.getCurrentTotalPages();
    const page = Number(a?.result ?? a);
    const pages = Number(b?.result ?? b);
    if (!(pages > 0) || !(page >= 0)) return null;
    return {page, pages};
  } catch (e) {
    return null;
  }
}

/** open a book at a page (0-based) with the plugin kit; falls back to opening it normally */
export async function openAt(path: string, page: number): Promise<string | null> {
  try {
    // the kit can hang without an answer: after 4 seconds open the book the usual way instead
    const r: any = await Promise.race([PluginFileAPI.openFile(path, Math.max(0, Math.floor(page))), new Promise(res => setTimeout(() => res({success: false, timeout: true}), 4000))]);
    if (r && r.success === false) return openBook(path, 'reader');
    setTimeout(() => {
      PluginManager.closePluginView().catch(() => {});
    }, 600);
    return null;
  } catch (e) {
    return openBook(path, 'reader');
  }
}

/** open a book at a page (0-based) with PluginFileAPI.openFile and keep PurrinkShelf open over it; null when the reader took it */
export async function openStay(path: string, page: number): Promise<string | null> {
  if (!KIT_OPENS.test(path)) return 'not a format the kit opens';
  try {
    const r: any = await Promise.race([PluginFileAPI.openFile(path, Math.max(0, Math.floor(page))), new Promise(res => setTimeout(() => res({success: false, timeout: true}), 5000))]);
    if (r && r.success === false) return r.timeout ? 'no answer' : r.error?.message || 'refused';
    return null;
  } catch (e: any) {
    return e?.message || String(e);
  }
}

export function closeView() {
  PluginManager.closePluginView().catch(() => {});
}

/** the text on one page of the document PurrinkShelf was opened over (0-based), or '' */
export async function pageText(page: number): Promise<string> {
  try {
    const r: any = await Promise.race([PluginDocAPI.getCurrentDocText(Math.max(0, Math.floor(page))), new Promise(res => setTimeout(() => res(''), 1500))]);
    const t = r?.result ?? r;
    return typeof t === 'string' ? t : '';
  } catch (e) {
    return '';
  }
}

/** turn the open document to a page (0-based) and close PurrinkShelf so you can read */
export async function jumpTo(page: number): Promise<boolean> {
  try {
    const target = Math.max(0, Math.floor(page));
    const r: any = await Promise.race([PluginCommAPI.jumpToPage(target), new Promise(res => setTimeout(() => res({success: false}), 3000))]);
    if (r && r.success === false) return false;
    // make sure the page really turned before closing
    await new Promise(res => setTimeout(res, 300));
    const now: any = await PluginCommAPI.getCurrentPageNum().catch(() => null);
    const at = Number(now?.result ?? now);
    if (Number.isFinite(at) && at !== target) return false;
    PluginManager.closePluginView().catch(() => {});
    return true;
  } catch (e) {
    return false;
  }
}

/** turn the open document to a page without closing PurrinkShelf; true when the reader says it did */
export async function turnTo(page: number): Promise<boolean> {
  try {
    const r: any = await Promise.race([PluginCommAPI.jumpToPage(Math.max(0, Math.floor(page))), new Promise(res => setTimeout(() => res({success: false}), 3000))]);
    return !(r && r.success === false);
  } catch (e) {
    return false;
  }
}
