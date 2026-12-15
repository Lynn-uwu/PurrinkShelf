/**
 * PurrinkShelf - a library for the Supernote.
 * Pick any folder as a library; books are listed by file name; add titles, tags,
 * descriptions and covers on the device; filter by folder and tag; tap to read.
 */
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Dimensions, Image, Keyboard, PanResponder, Platform, Pressable as RNPressable, ScrollView, StyleSheet, Text as RNText, TextInput as RNTextInput, View as RNView} from 'react-native';
import {PluginManager, RattaFileSelector as FileSelector} from 'sn-plugin-lib';
import {bareTitle, goodreadsCsv, isGenre, parseAo3, parseBookInfo, parseTable, readSiteExport} from './src/sites';
import {LICENSE_TEXT, SOURCE, SUPPORT, VERSION} from './src/about';
import {PROFILE_PARTS, Wish, authorOf, hoursText, ratingOf, readMinutes, setDashAuthor, shownTitle, splitDash, similar} from './src/library';
import {Collection as Coll, COLLECTION_TEMPLATES, READ_STATES, ReadState, allStates, setCustomStates, RULE_FIELDS, Rule, RuleField, STARTER_COLLECTIONS, inCollection, readLabel, setReading, timesRead} from './src/library';
import {CAL_FIELDS, CalField, calPatch, calSame, calValue} from './src/library';
import {AppState, Book, ChapterMark, DEFAULT_SETTINGS, PAPER_DIR, EMPTY_STATE, Lib, MAX_NOTES, Meta, MetaStore, Note, NoteColor, Settings, Snap, SortBy, Vol, arrange, catsOf, folderCats, hasDetails, missingBooks, needsDetails, norm, reconcile, pluginFile, readOnlyLibs, Backup, BACKUP_NAME, DEFAULT_BACKUP_DIR, isSetUp, readBackup, restoreMeta, writeBackup, coverFor, loadCache, loadLibraries, loadMeta, loadSettings, loadState, saveLibraries, saveMeta, saveSettings, saveState, scanLibrary} from './src/library';
import {on} from './src/events';
import {HELP, HelpTopic, searchHelp} from './src/help';
import {SHEET_NAME, list as cells, parseCsv} from './src/sheet';
import {makeWorkbook, readWorkbook} from './src/xlsx';
const SITE_EXPORT = 'PurrinkShelf for Goodreads and StoryGraph.csv';
const XLSX_NAME = 'PurrinkShelf books.xlsx';
import {LOG_PATH, installGlobalHandler, log, recentLog, reportError, setErrorScreen} from './src/log';
import {ICONS, IconName} from './src/icons';
import {readText, readZip, removePaper, writeText, writeZip} from './src/native';
import {Chapter, Entry, copyImage, copyText, closeView, currentFile, currentNote, currentPage, openStay, epubContents, epubMeta, jumpTo, openAt, pageText, turnTo, parseOpf, hasNative, listDir, openBook, openFileManager, pasteIntoNote, screenshotDir, storageRoots} from './src/native';

const {width: W, height: H} = Dimensions.get('window');
const S = Math.min(W, H) / 702; // designed for a 702-wide screen, then scaled
const px = (n: number) => Math.round(n * S);
const BLACK = '#000000';
const LIST_PER_PAGE = 6;
const TASK_BUMP = px(12); // room above the bar for the round button and its ears, inside the bar's own box
const TASK_H = px(80) + TASK_BUMP;
const DIP_IMG = require('./assets/taskbar-dip.png'); // drawn in tools/logo/taskbar-dip.svg
// the Cat look (Settings): cat pictures cut from tools/cats/source-sheet.png by tools/cats/cut.py
const CAT_IMG = {
  peek: require('./assets/cat/peek.png'),
  ears: require('./assets/cat/ears.png'),
  paw: require('./assets/cat/paw.png'),
  loaf: require('./assets/cat/loaf.png'),
  sitting: require('./assets/cat/sitting.png'),
  sleepy: require('./assets/cat/sleepy.png'),
  stretch: require('./assets/cat/stretch.png'),
};
// height / width of each picture
const CAT_RATIO: {[k in keyof typeof CAT_IMG]: number} = {peek: 0.5349, ears: 0.4848, paw: 0.8213, loaf: 0.7054, sitting: 1.0231, sleepy: 0.8558, stretch: 0.9286};
let CAT = false; // set from Settings on every render
const TOGGLE_EARS = require('./assets/cat/toggle-ears.png'); // cut from tools/cats/toggle-source.png
const TOGGLE_EARS_OFF = require('./assets/cat/toggle-ears-off.png'); // the same ears in outline, filled white (tools/cats/toggle_off.py)

// ---------- the hand-drawn look (Settings › Look): every ink border becomes a slightly wobbly pen line ----------
// The line pictures (tools/sketch/make.py) are cropped, never stretched, so the wobble looks the same on short and long edges.
// View, Pressable, Text and TextInput below stand in for React Native's own: with the look off they are the same.
let SKETCH = false;
const SK_H = require('./assets/sketch/h.png');
const SK_V = require('./assets/sketch/v.png');
const SK_LEN = 1400; // design units long
const SK_T = 8; // design units across; the line in its middle is about SK_LINE thick
const SK_LINE = 2.2;
type Ink = {t: number; r: number; b: number; l: number; color: string; tl: number; tr: number; br: number; bl: number};
const isInk = (c: any) => typeof c === 'string' && c !== 'transparent' && !/^(#fff\b|#ffffff|white|rgba\(255)/i.test(c);
function inkOf(f: any): Ink | null {
  if (!f || f.borderStyle === 'dashed' || f.borderStyle === 'dotted') return null;
  if (f.borderLeftColor || f.borderTopColor || f.borderRightColor || f.borderBottomColor) return null; // drawn shapes (the note fold)
  const w = f.borderWidth || 0;
  const t = f.borderTopWidth ?? w, r = f.borderRightWidth ?? w, b = f.borderBottomWidth ?? w, l = f.borderLeftWidth ?? w;
  if (!(t || r || b || l)) return null;
  const color = f.borderColor || BLACK;
  if (!isInk(color)) return null;
  const R = f.borderRadius || 0;
  return {t, r, b, l, color, tl: f.borderTopLeftRadius ?? R, tr: f.borderTopRightRadius ?? R, br: f.borderBottomRightRadius ?? R, bl: f.borderBottomLeftRadius ?? R};
}
const pad = (f: any, side: 'Top' | 'Right' | 'Bottom' | 'Left') =>
  f['padding' + side] ?? (side === 'Top' || side === 'Bottom' ? f.paddingVertical : f.paddingHorizontal) ?? f.padding ?? 0;
/** the same box without its border: the border's width moves into the padding, so nothing shifts */
const unborder = (f: any, k: Ink) => ({
  borderWidth: 0, borderTopWidth: 0, borderRightWidth: 0, borderBottomWidth: 0, borderLeftWidth: 0,
  paddingTop: pad(f, 'Top') + k.t, paddingRight: pad(f, 'Right') + k.r, paddingBottom: pad(f, 'Bottom') + k.b, paddingLeft: pad(f, 'Left') + k.l,
});
function SketchLines({k}: {k: Ink}) {
  const [size, setSize] = useState<{w: number; h: number} | null>(null);
  const seed = useRef(Math.floor(Math.random() * 4)).current; // a different stretch of wobble per box
  const tint = k.color === BLACK || k.color === '#000' ? undefined : k.color;
  const edge = (side: 'top' | 'bottom' | 'left' | 'right', bw: number, a: number, z: number, i: number) => {
    if (!bw) return null;
    const across = side === 'top' || side === 'bottom';
    const th = Math.max(1, (SK_T * bw) / SK_LINE); // the picture's thickness for this border width
    const off = bw / 2 - th / 2; // centre the line where the border's middle was
    const shift = -px(((seed + i) % 4) * 100 + 20); // the picture is longer than the screen plus the biggest shift
    const box: any = across
      ? {position: 'absolute', left: a, right: z, height: th, [side]: off, overflow: 'hidden'}
      : {position: 'absolute', top: a, bottom: z, width: th, [side]: off, overflow: 'hidden'};
    const pic: any = across ? {width: px(SK_LEN), height: th, marginLeft: shift} : {width: th, height: px(SK_LEN), marginTop: shift};
    return (
      <RNView key={side} style={box}>
        <Image source={across ? SK_H : SK_V} style={[pic, tint ? {tintColor: tint} : null]} resizeMode="stretch" />
      </RNView>
    );
  };
  const corner = (v: 'top' | 'bottom', hz: 'left' | 'right', rad: number, bw: number) => {
    if (!size || rad <= 0 || !bw) return null;
    const r = Math.min(rad, size.w / 2, size.h / 2);
    if (r < 1) return null;
    return (
      <RNView key={v + hz} style={{position: 'absolute', [v]: 0, [hz]: 0, width: r, height: r, overflow: 'hidden'}}>
        <RNView style={{position: 'absolute', [v]: 0, [hz]: 0, width: 2 * r, height: 2 * r, borderRadius: r, borderWidth: bw, borderColor: k.color}} />
      </RNView>
    );
  };
  const cl = (rad: number) => (size ? Math.min(rad, size.w / 2, size.h / 2) : rad);
  return (
    <RNView pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={e => setSize({w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height})}>
      {size ? (
        <>
          {edge('top', k.t, k.t && k.l ? cl(k.tl) : 0, k.t && k.r ? cl(k.tr) : 0, 0)}
          {edge('bottom', k.b, k.b && k.l ? cl(k.bl) : 0, k.b && k.r ? cl(k.br) : 0, 1)}
          {edge('left', k.l, k.l && k.t ? cl(k.tl) : 0, k.l && k.b ? cl(k.bl) : 0, 2)}
          {edge('right', k.r, k.r && k.t ? cl(k.tr) : 0, k.r && k.b ? cl(k.br) : 0, 3)}
          {k.t || k.l ? corner('top', 'left', k.tl, Math.max(k.t, k.l)) : null}
          {k.t || k.r ? corner('top', 'right', k.tr, Math.max(k.t, k.r)) : null}
          {k.b || k.l ? corner('bottom', 'left', k.bl, Math.max(k.b, k.l)) : null}
          {k.b || k.r ? corner('bottom', 'right', k.br, Math.max(k.b, k.r)) : null}
        </>
      ) : null}
    </RNView>
  );
}
function View(props: React.ComponentProps<typeof RNView>) {
  const k = SKETCH ? inkOf(StyleSheet.flatten(props.style)) : null;
  if (!k) return <RNView {...props} />;
  const f = StyleSheet.flatten(props.style) as any;
  // lines go on top, except on a box whose children are meant to stand over its edge (the bottom bar's round button)
  const under = f.overflow === 'visible';
  return (
    <RNView {...props} style={[props.style, unborder(f, k)]}>
      {under ? <SketchLines k={k} /> : null}
      {props.children}
      {under ? null : <SketchLines k={k} />}
    </RNView>
  );
}
function Pressable(props: React.ComponentProps<typeof RNPressable>) {
  const k = SKETCH && typeof props.style !== 'function' ? inkOf(StyleSheet.flatten(props.style as any)) : null;
  if (!k) return <RNPressable {...props} />;
  return (
    <RNPressable {...props} style={[props.style as any, unborder(StyleSheet.flatten(props.style as any), k)]}>
      {props.children as any}
      <SketchLines k={k} />
    </RNPressable>
  );
}
// the box half of a style (margins, size, border) goes on a wrapper; the text half stays on the text
const BOX_KEYS = ['margin', 'marginTop', 'marginBottom', 'marginLeft', 'marginRight', 'marginHorizontal', 'marginVertical', 'flex', 'flexGrow', 'flexShrink', 'flexBasis', 'alignSelf', 'width', 'minWidth', 'maxWidth', 'borderRadius', 'position', 'top', 'left', 'right', 'bottom', 'transform'];
function split(f: any, k: Ink) {
  const box: any = {}, inner: any = {};
  for (const key of Object.keys(f)) {
    if (key.startsWith('border')) continue;
    if (BOX_KEYS.includes(key)) box[key] = f[key];
    else inner[key] = f[key];
  }
  box.paddingTop = k.t; box.paddingRight = k.r; box.paddingBottom = k.b; box.paddingLeft = k.l;
  if (typeof f.height === 'number') inner.height = f.height - k.t - k.b;
  return {box, inner};
}
function Text(props: React.ComponentProps<typeof RNText>) {
  const f = SKETCH ? StyleSheet.flatten(props.style) : null;
  const k = f ? inkOf(f) : null;
  if (!k) return <RNText {...props} />;
  const {box, inner} = split(f, k);
  return (
    <RNView style={box} pointerEvents="box-none">
      <RNText {...props} style={inner} />
      <SketchLines k={k} />
    </RNView>
  );
}
// ---------- keyboard: the box being typed in always moves up above the keyboard ----------
// The whole box goes to the middle of the space above the keyboard, so every new line stays in view. A box taller than the space
// left is shortened to fit, and then it scrolls inside itself to keep the line being typed in view.
type Typing = {el: RNTextInput | null; setCap: (h: number | undefined) => void};
let typingIn: ((t: Typing | null) => void) | null = null;
let typingChanged: (() => void) | null = null;
function KeyboardLift({children}: {children: React.ReactNode}) {
  const [lift, setLift] = useState(0);
  const liftRef = useRef(0);
  const kb = useRef(0);
  const cur = useRef<Typing | null>(null);
  const update = useCallback(() => {
    const t = cur.current;
    const el: any = t?.el;
    if (!t || !el || !kb.current || !el.measureInWindow) {
      t?.setCap(undefined);
      liftRef.current = 0;
      setLift(0);
      return;
    }
    el.measureInWindow((_x: number, y: number, _w: number, h: number) => {
      const top = y + liftRef.current; // where the box is without the lift
      const room = H - kb.current - px(28); // the space above the keyboard, with a gap at each end
      const tall = h > room;
      t.setCap(tall ? room : undefined);
      const boxH = tall ? room : h;
      // the box sits in the middle of the space above the keyboard (never past the top of the screen)
      const middle = (H - kb.current) / 2;
      const up = Math.max(0, Math.min(top - px(12), top + boxH / 2 - middle));
      liftRef.current = up;
      setLift(up);
    });
  }, []);
  useEffect(() => {
    typingIn = t => {
      if (!t && cur.current) cur.current.setCap(undefined);
      cur.current = t;
      setTimeout(update, 60);
    };
    typingChanged = () => setTimeout(update, 30); // the box grew a line
    const show = Keyboard.addListener('keyboardDidShow', e => {
      kb.current = e.endCoordinates?.height || 0;
      update();
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      kb.current = 0;
      update();
    });
    if (Platform.OS === 'web') (globalThis as any).__fakeKeyboard = (h: number) => { kb.current = h; update(); }; // the preview has no keyboard
    return () => {
      typingIn = null;
      typingChanged = null;
      show.remove();
      hide.remove();
    };
  }, [update]);
  return <RNView style={{flex: 1, transform: [{translateY: -lift}]}}>{children}</RNView>;
}
const TextInput = React.forwardRef<RNTextInput, React.ComponentProps<typeof RNTextInput>>((props, ref) => {
  const local = useRef<RNTextInput | null>(null);
  const [cap, setCap] = useState<number | undefined>(undefined);
  const setRef = (r: RNTextInput | null) => {
    local.current = r;
    if (typeof ref === 'function') ref(r);
    else if (ref) (ref as any).current = r;
  };
  const p = {
    ...props,
    onFocus: (e: any) => { typingIn?.({el: local.current, setCap}); props.onFocus?.(e); },
    onBlur: (e: any) => { typingIn?.(null); props.onBlur?.(e); },
    onContentSizeChange: (e: any) => { typingChanged?.(); props.onContentSizeChange?.(e); },
  };
  const capStyle = cap ? {maxHeight: cap, height: Math.min(cap, (StyleSheet.flatten(props.style) as any)?.height || cap)} : null;
  const f = SKETCH ? StyleSheet.flatten(props.style) : null;
  const k = f ? inkOf(f) : null;
  if (!k) return <RNTextInput ref={setRef} {...p} style={[props.style, capStyle]} />;
  const {box, inner} = split(f, k);
  return (
    <RNView style={box}>
      <RNTextInput ref={setRef} {...p} style={[inner, capStyle]} />
      <SketchLines k={k} />
    </RNView>
  );
});
const CatImg = ({name, w, style}: {name: keyof typeof CAT_IMG; w: number; h?: number; style?: any}) => (
  <Image source={CAT_IMG[name]} style={[{width: w, height: Math.round(w * CAT_RATIO[name]), pointerEvents: 'none'}, style]} resizeMode="contain" />
);
/** two little paw prints walking into a sticky note's bottom-left corner */
const PawTrail = () => (
  <RNView pointerEvents="none" style={{position: 'absolute', left: px(8), bottom: px(6), width: px(44), height: px(34)}}>
    <CatImg name="paw" w={px(16)} style={{position: 'absolute', left: 0, top: 0, transform: [{rotate: '-28deg'}]}} />
    <CatImg name="paw" w={px(16)} style={{position: 'absolute', left: px(22), top: px(14), transform: [{rotate: '-18deg'}]}} />
  </RNView>
);
// picture sizes (the Supernote screen is 300 pixels per inch: 600 px is about 51 mm)
const SIZE_COVER = '2:3 tall, e.g. 600 × 900 px (about 51 × 76 mm on the screen)';
const SIZE_COLL = '4:3 wide, e.g. 800 × 600 px (about 68 × 51 mm on the screen)';
const GRID_PER_PAGE = 12;
const READ = 'plugin.permission.FILE:READ';
const WRITE = 'plugin.permission.FILE:WRITE';

type Screen =
  | {kind: 'home'}
  | {kind: 'bookmarks'}
  | {kind: 'profile'}
  | {kind: 'quotes'}
  | {kind: 'wishlist'}
  | {kind: 'new'}
  | {kind: 'gallery'; what: 'recent' | 'genres'}
  | {kind: 'libraries'}
  | {kind: 'missing'}
  | {kind: 'browse'; path: string | null; for?: 'backup' | 'restore'}
  | {kind: 'pickroot'; file: string}
  | {kind: 'library'}
  | {kind: 'book'; key: string; from?: From}
  | {kind: 'edit'; key: string; from?: From; viaBook?: boolean}
  | {kind: 'coledit'; id: string | null}
  | {kind: 'help'; topic?: string}
  | {kind: 'exclude'; lib: string; path: string};
type From = 'home' | 'bookmarks' | 'library' | 'new' | 'profile' | 'quotes' | 'wishlist';
/** one book anywhere in any library */
type Found = {lib: Lib; book: Book; meta: Meta; isNew?: boolean};
type TagState = {[t: string]: 1 | -1}; // keys are "g:Genre", "t:Tag", "c:Category" or "f:flag"
type FilterKind = 'g' | 't' | 'c' | 'a' | 'w' | 'R' | 'F' | 'S' | 'H' | 'l' | 's';
// the Filters panel's tabs: g genre, t tags, a author, w warnings, l language, s reading status, f more; AO3: R rating, F fandom, S ship, H character
const KIND_NAMES: {[k: string]: string} = {g: 'Genre', t: 'Tags', a: 'Author', w: 'Content warnings', l: 'Language', s: 'Reading status', f: 'More filters', R: 'Rating (AO3)', F: 'Fandom (AO3)', S: 'Ship (AO3)', H: 'Character (AO3)'};
const KIND_SHORT: {[k: string]: string} = {g: 'Genre', t: 'Tags', a: 'Author', w: 'Warnings', l: 'Language', s: 'Status', f: 'More', R: 'Rating', F: 'Fandom', S: 'Ship', H: 'Chars'};
const KIND_ONE: {[k: string]: string} = {g: 'genre', t: 'tag', a: 'author', w: 'warning', l: 'language', s: 'status', R: 'rating', F: 'fandom', S: 'ship', H: 'character'};
const KIND_MANY: {[k: string]: string} = {g: 'genres', t: 'tags', a: 'authors', w: 'warnings', l: 'languages', s: 'statuses', R: 'ratings', F: 'fandoms', S: 'ships', H: 'characters'};

const PERMS: {id: string; icon: IconName; label: string; why: string}[] = [
  {id: READ, icon: 'library', label: 'Read files', why: 'Find the books in your library folders'},
  {id: WRITE, icon: 'save', label: 'Write files', why: 'Save tags, notes, covers and the backup'},
];
/** 0 = not allowed, 1 = this time only, 2 = always */
async function permStatus(): Promise<{[p: string]: number}> {
  const r: {[p: string]: number} = {};
  for (const p of PERMS) {
    try {
      r[p.id] = Number(await PluginManager.hasPermission(p.id)) || 0;
    } catch (e) {
      r[p.id] = 2; // this Supernote doesn't use plugin permissions
    }
  }
  return r;
}

// ---------- small building blocks ----------
function Btn({label, icon, onPress, dark, small, style, a11y}: {label?: string; icon?: IconName; onPress: () => void; dark?: boolean; small?: boolean; style?: any; a11y?: string}) {
  return (
    <Pressable onPress={onPress} hitSlop={px(6)} accessibilityRole="button" accessibilityLabel={a11y || label} style={[st.btn, small && st.btnSmall, dark && st.btnDark, {flexDirection: 'row', justifyContent: 'center'}, style]}>
      {icon ? <Icon name={icon} size={small ? px(24) : px(28)} color={dark ? '#ffffff' : BLACK} /> : null}
      {label ? <Text style={[st.btnText, small && st.btnTextSmall, dark && {color: '#ffffff'}, icon && {marginLeft: px(8)}]}>{label}</Text> : null}
    </Pressable>
  );
}

function Icon({name, size, color}: {name: IconName; size?: number; color?: string}) {
  const sz = size || px(26);
  return <Image source={ICONS[name]} style={{width: sz, height: sz, tintColor: color || BLACK}} />;
}

/** a round icon button; "bare" drops the outline */
// ---------- swipe left or right to turn pages: every page arrow joins the swipe area it sits in ----------
type SwipeH = {dir: -1 | 1; go: React.MutableRefObject<(() => void) | null>; at: React.RefObject<RNView | null>};
const SwipeCtx = React.createContext<{add: (h: SwipeH) => () => void} | null>(null);
const PAGER = /^(previous( page)?|next( page)?|newer|older)$/i;
/**
 * A part of the screen where a sideways swipe turns its pages, like tapping its arrows: left = next, right = previous.
 * The newest arrows win, so a page opened on top takes the swipe from the one under it. `stop`: a swipe here never
 * reaches what lies underneath (a card over the library).
 */
function SwipeArea({children, style, stop}: {children: React.ReactNode; style?: any; stop?: boolean}) {
  const hs = useRef<SwipeH[]>([]);
  const fired = useRef(false);
  const turn = async (g: {dx: number; x0: number; y0: number}) => {
    const dir = g.dx < 0 ? 1 : -1;
    const mine = hs.current.filter(h => h.dir === dir);
    if (mine.length <= 1) return mine[0]?.go.current?.();
    // several page arrows here: the ones that belong to where the swipe started. A part's arrows sit at its top
    // (a heading) or bottom: take the nearest arrows above the swipe, else the nearest below.
    const spots = await Promise.all(
      mine.map(h => new Promise<{h: SwipeH; x: number; y: number} | null>(res => {
        const v = h.at.current;
        if (!v) return res(null);
        v.measureInWindow((x, y, w, hh) => res(w || hh ? {h, x: x + w / 2, y: y + hh / 2} : null));
      })),
    );
    const seen = spots.filter(Boolean) as {h: SwipeH; x: number; y: number}[];
    if (!seen.length) return mine[mine.length - 1]?.go.current?.();
    const above = seen.filter(s => s.y <= g.y0 + px(30));
    const pick = (l: typeof seen) => l.sort((a, b) => Math.abs(a.y - g.y0) - Math.abs(b.y - g.y0) || Math.abs(a.x - g.x0) - Math.abs(b.x - g.x0))[0];
    (pick(above.length ? above : seen)?.h.go.current || (() => {}))();
  };
  const ctx = useMemo(() => ({add: (h: SwipeH) => { hs.current.push(h); return () => { hs.current = hs.current.filter(x => x !== h); }; }}), []);
  const pr = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > px(8) && Math.abs(g.dx) > Math.abs(g.dy) * 1.2 && (!!stop || hs.current.length > 0),
        onPanResponderGrant: () => { fired.current = false; },
        // a short swipe is enough: turn as soon as the finger has moved about a finger's width sideways
        onPanResponderMove: (_, g) => { if (!fired.current && Math.abs(g.dx) >= px(36)) { fired.current = true; turn(g); } },
        onPanResponderRelease: (_, g) => {
          // a quick flick counts too, even if short
          if (!fired.current && (Math.abs(g.dx) >= px(20) && Math.abs(g.vx) > 0.25)) { fired.current = true; turn(g); }
        },
        onPanResponderTerminationRequest: () => false, // once a swipe is ours, the areas around it don't take it
      }),
    [stop],
  );
  return (
    <SwipeCtx.Provider value={ctx}>
      <View style={style} {...pr.panHandlers}>{children}</View>
    </SwipeCtx.Provider>
  );
}
function IconBtn({name, onPress, label, dark, bare, size, iconSize, disabled, style, onLongPress}: {
  name: IconName;
  onPress: () => void;
  label: string; // read out by screen readers, not shown
  dark?: boolean;
  bare?: boolean;
  size?: number;
  iconSize?: number;
  disabled?: boolean;
  style?: any;
  onLongPress?: () => void;
}) {
  const sz = size || px(46);
  // a page arrow: a swipe in its area does the same
  const sw = React.useContext(SwipeCtx);
  const dir: 0 | -1 | 1 = (name === 'back' || name === 'forward') && PAGER.test(label) ? (name === 'back' ? -1 : 1) : 0;
  const go = useRef<(() => void) | null>(null);
  const at = useRef<RNView | null>(null);
  go.current = dir && !disabled ? onPress : null;
  useEffect(() => (sw && dir ? sw.add({dir, go, at}) : undefined), [sw, dir]);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      hitSlop={px(6)}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[{width: sz, height: sz, borderRadius: sz / 2, alignItems: 'center', justifyContent: 'center'}, !bare && st.iconRing, dark && st.btnDark, disabled && st.dim, style]}>
      <RNView ref={at} collapsable={false}>
        <Icon name={name} size={iconSize || Math.round(sz * 0.56)} color={dark ? '#ffffff' : BLACK} />
      </RNView>
    </Pressable>
  );
}

function Pill({label, onPress, active, small, tiny, width, toggle}: {label: string; onPress?: () => void; active?: boolean; small?: boolean; tiny?: boolean; width?: number; toggle?: boolean}) {
  const cat = CAT && toggle; // only switches become cats; tags and labels stay plain pills
  const text = <Text style={[st.pillText, small && {fontSize: px(14), lineHeight: px(19)}, tiny && {fontSize: px(13), lineHeight: px(17)}, active && {color: '#ffffff'}]}>{cat ? label.replace(/^✓\s*/, '') : label}</Text>;
  if (!cat) {
    return (
      <Pressable onPress={onPress} hitSlop={px(4)} style={[st.pill, small && st.pillSmall, tiny && st.pillTiny, active && st.pillActive, width ? {width, alignItems: 'center', marginRight: 0, height: px(36), justifyContent: 'center'} : null]}>
        {text}
      </Pressable>
    );
  }
  // the Cats look: every toggle is a little cat. On: a black cat with white eyes. Off: the same cat in outline, facing the other way.
  // The ears sit inside a box that is a little taller than the pill, so the screen redraws them when the cat turns (on e-ink an
  // ear drawn outside its box stayed behind).
  const room = px(10);
  const side = width ? px(14) : px(5);
  const after = width ? 0 : px(6);
  return (
    <RNView style={{paddingTop: room, marginTop: px(5) - room, marginBottom: px(3), marginRight: after}}>
      <Pressable onPress={onPress} hitSlop={px(4)} style={[st.pill, small && st.pillSmall, active && st.pillActive, {marginTop: 0, marginBottom: 0, marginRight: 0}, active ? {paddingLeft: px(6)} : {paddingRight: px(6)}, width ? {width, alignItems: 'center', height: px(36), justifyContent: 'center'} : null]}>
        <RNView style={{flexDirection: active ? 'row' : 'row-reverse', alignItems: 'center'}}>
          <RNView style={[st.catEye, !active && {backgroundColor: BLACK}]} />
          <RNView style={[st.catEye, !active && {backgroundColor: BLACK}, active ? {marginLeft: px(4), marginRight: px(7)} : {marginRight: px(4), marginLeft: px(7)}]} />
          {text}
        </RNView>
      </Pressable>
      {active ? (
        <Image key="on" source={TOGGLE_EARS} style={{position: 'absolute', zIndex: 2, left: side, top: room - px(7), width: px(30), height: px(8)}} resizeMode="stretch" />
      ) : (
        <Image key="off" source={TOGGLE_EARS_OFF} style={{position: 'absolute', zIndex: 2, right: side - px(2.37) + after, top: room - px(9.25), width: px(34.7), height: px(12.75), transform: [{scaleX: -1}]}} resizeMode="stretch" />
      )}
    </RNView>
  );
}

function Cover({uri, w, h, title, isNew, badge}: {uri?: string | null; w: number; h: number; title?: string; isNew?: boolean; badge?: string}) {
  const [bad, setBad] = useState(false);
  const img =
    !uri || bad ? (
      <View style={[st.noCover, SKETCH && {borderWidth: 0}, {width: w, height: h}]}>
        {title ? <Text style={[st.noCoverText, {fontSize: Math.max(px(9), Math.round(w / 9))}]} numberOfLines={5}>{title}</Text> : null}
      </View>
    ) : (
      <Image source={{uri: /^[a-z]+:/i.test(uri) ? uri : 'file://' + uri}} style={{width: w, height: h}} resizeMode="cover" onError={() => setBad(true)} />
    );
  const tag = badge || (isNew ? 'NEW' : '');
  if (SKETCH) {
    // soft corners and a pen line around the picture
    const r = Math.max(px(5), Math.round(Math.min(w, h) * 0.07));
    return (
      <View style={{width: w, height: h, borderRadius: r, overflow: 'hidden', borderWidth: w < px(70) ? 1.5 : 2, borderColor: BLACK}}>
        <RNView style={{position: 'absolute', top: 0, left: 0, width: w, height: h}}>{img}</RNView>
        {tag ? <View style={st.newBadge}><Text style={[st.newBadgeText, badge ? {fontSize: Math.max(px(9), Math.min(px(11), Math.round(w / 11))), letterSpacing: 0} : null]}>{tag}</Text></View> : null}
      </View>
    );
  }
  if (!tag) return img;
  return (
    <View style={{width: w, height: h}}>
      {img}
      <View style={st.newBadge}><Text style={[st.newBadgeText, badge ? {fontSize: Math.max(px(9), Math.min(px(11), Math.round(w / 11))), letterSpacing: 0} : null]}>{tag}</Text></View>
    </View>
  );
}

function ViewIcon({kind, on, onPress}: {kind: 'list' | 'grid'; on: boolean; onPress: () => void}) {
  return <IconBtn name={kind} label={kind === 'list' ? 'List view' : 'Grid view'} dark={on} onPress={onPress} size={px(42)} style={{marginLeft: px(8), borderRadius: px(10)}} />;
}

function FilterRow({label, count, state, onPress}: {label: string; count: number; state: 0 | 1 | -1; onPress: () => void}) {
  return (
    <Pressable onPress={onPress} style={st.fRow} hitSlop={px(2)}>
      <View style={[st.box, state === 1 && st.btnDark, state === -1 && {borderStyle: 'dashed'}]}>
        <Text style={[st.boxMark, state === 1 && {color: '#ffffff'}]}>{state === 1 ? '✓' : state === -1 ? '✕' : ' '}</Text>
      </View>
      <Text style={[st.fLabel, state === -1 && {textDecorationLine: 'line-through'}, count === 0 && state === 0 && {color: '#999999'}]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={st.fCount}>{count}</Text>
    </Pressable>
  );
}

function Header({left, title, onLeft, right, onHelp}: {left?: string; title: string; onLeft?: () => void; right?: React.ReactNode; onHelp?: () => void}) {
  return (
    <View style={st.header}>
      <View style={{minWidth: px(110), flexDirection: 'row'}}>
        {left && onLeft ? <IconBtn bare name="back" label={left} onPress={onLeft} iconSize={px(30)} /> : null}
        {onHelp ? <IconBtn bare name="help" label="How to use PurrinkShelf" onPress={onHelp} iconSize={px(30)} /> : null}
      </View>
      <Text style={st.headerTitle} numberOfLines={1}>{title}</Text>
      <View style={{minWidth: px(110), flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center'}}>
        {right}
        <CloseBtn />
      </View>
    </View>
  );
}
const CloseBtn = () => <IconBtn bare name="close" label="Close PurrinkShelf" onPress={() => PluginManager.closePluginView()} iconSize={px(30)} />;

// ---------- the app ----------
installGlobalHandler();

/** Shows what went wrong instead of letting PurrinkShelf close, so it can be reported. */
class Guard extends React.Component<{children: React.ReactNode}, {err: {message: string; stack?: string} | null}> {
  state = {err: null as {message: string; stack?: string} | null};
  componentDidMount() {
    setErrorScreen(err => this.setState({err}));
  }
  static getDerivedStateFromError(e: any) {
    return {err: {message: `Screen: ${e?.message || String(e)}`, stack: e?.stack}};
  }
  componentDidCatch(e: any) {
    log('ERROR', 'Screen:', e?.message || String(e), e?.stack || '');
  }
  render() {
    const err = this.state.err;
    if (!err) return this.props.children;
    return (
      <View style={[st.screen, {padding: px(24)}]}>
        <Text style={st.h2}>Something went wrong</Text>
        <Text style={[st.para, {fontSize: px(18)}]}>{'PurrinkShelf stopped this instead of closing. A photo of this screen helps fix it.'}</Text>
        <View style={{borderWidth: 1.5, borderColor: BLACK, borderRadius: px(10), padding: px(12), marginVertical: px(12)}}>
          <Text style={{fontSize: px(17), fontWeight: 'bold', color: BLACK}}>{err.message}</Text>
          <Text style={{fontSize: px(12), color: '#333333', marginTop: px(6)}} numberOfLines={10}>{err.stack || ''}</Text>
        </View>
        <Text style={st.small}>{'Last steps:'}</Text>
        <Text style={{fontSize: px(12), color: '#333333'}} numberOfLines={12}>{recentLog().slice(-12).join('\n')}</Text>
        <Text style={[st.small, {marginTop: px(10)}]}>{`Full log: ${LOG_PATH.replace('/storage/emulated/0/', '')}`}</Text>
        <View style={{flexDirection: 'row', marginTop: px(16)}}>
          <Btn dark icon="home" label="Back to Home" onPress={() => this.setState({err: null})} style={{flex: 1, marginRight: px(10)}} />
          <Btn icon="close" a11y="Close PurrinkShelf" onPress={() => PluginManager.closePluginView()} />
        </View>
      </View>
    );
  }
}

export default function App(): React.JSX.Element {
  return (
    <Guard>
      <KeyboardLift>
        <SwipeArea style={{flex: 1}}>
          <PurrinkShelfApp />
        </SwipeArea>
      </KeyboardLift>
    </Guard>
  );
}

function PurrinkShelfApp(): React.JSX.Element {
  const [screen, setScreen] = useState<Screen>({kind: 'home'});
  const [app, setApp] = useState<AppState>(EMPTY_STATE);
  useEffect(() => {
    log('screen', screen.kind, (screen as any).path || (screen as any).key || '');
  }, [screen]);
  const [showSettings, setShowSettings] = useState(false);
  const [setsAt, setSetsAt] = useState<SetPage | undefined>(undefined); // open Settings straight at one page
  const [showActivity, setShowActivity] = useState(false);
  // a card opened from Settings closes back to Settings (one layer at a time), not to the page underneath
  const backToSettings = useRef(false);
  const fromSettings = (open: () => void) => { setShowSettings(false); backToSettings.current = true; open(); };
  // went somewhere else from that card (opened a library, a book…): nothing to go back to
  useEffect(() => {
    if (!['libraries', 'missing', 'exclude', 'browse', 'pickroot', 'help'].includes(screen.kind)) backToSettings.current = false;
  }, [screen.kind]);
  const closedLayer = () => {
    if (backToSettings.current) { backToSettings.current = false; setShowSettings(true); }
  };
  const [paperOpen, setPaperOpen] = useState(false);
  const [libs, setLibs] = useState<Lib[]>([]);
  const [lib, setLib] = useState<Lib | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [meta, setMeta] = useState<MetaStore>({version: 1, books: {}});
  const [covers, setCovers] = useState<{[k: string]: string | null}>({});
  const coverCache = useRef<{[k: string]: string | null}>({});
  const [message, setMessage] = useState<string | null>(null);
  const [askOpen, setAskOpen] = useState<{title: string; text: string; ok: string; go: () => void} | null>(null);
  const pendingJump = useRef<{key: string; file: string; i: number} | null>(null);
  const lastLook = useRef<{samples: string[]; onScreenOnly: boolean} | null>(null); // what the last page check saw (shown when it finds nothing) // a chapter to turn to once PurrinkShelf is opened inside its volume
  // short notes at the bottom that go away by themselves (never block the page).
  // A new one appears at the bottom and pushes the older ones up; each leaves 4.5 s after it came.
  const [toasts, setToasts] = useState<{id: number; t: string}[]>([]);
  const toastId = useRef(0);
  const say = (t: string) => {
    if (!t) return;
    changeApp(a => ({...a, activity: [{t, at: Date.now()}, ...(a.activity || [])].slice(0, 150)})); // kept in Settings › Activity
    const id = ++toastId.current;
    setToasts(l => [...l.filter(x => x.t !== t), {id, t}].slice(-3)); // at most three at once
    setTimeout(() => setToasts(l => l.filter(x => x.id !== id)), 4500);
  };
  const [scanning, setScanning] = useState<{[path: string]: boolean}>({});

  // filters (Mihon-style sheet: Filter, Category, Tags, Sort, Display)
  const [tags, setTags] = useState<TagState>({});
  const [mode, setMode] = useState<'all' | 'any'>('all');
  const [page, setPage] = useState(1);
  const [sheet, setSheet] = useState<SheetTab | null>(null); // sort and display
  const [cat, setCat] = useState<string | null>(null); // category picked at the top (null = All)
  const [catOpen, setCatOpen] = useState(false);
  const [fKind, setFKind] = useState<string>('g'); // filter panel tab: Genre, Tags, Author, Warnings, More, AO3's Fandom…
  const [fFind, setFFind] = useState(''); // "find a tag" in the filter panel
  const [azOpen, setAzOpen] = useState(false); // the A–Z letter keys
  const [fListH, setFListH] = useState(0); // the filter list's measured height
  const [ao3Only, setAo3Only] = useState(false); // AO3 works as their own library (Settings › AO3: Separate)
  const [tPage, setTPage] = useState(1);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const changeSettings = (patch: Partial<Settings>) => {
    setSettings(cur => {
      const n = {...cur, ...patch};
      saveSettings(n);
      return n;
    });
  };
  const grid = settings.libraryGrid;
  const setGrid = (v: boolean) => changeSettings({libraryGrid: v});
  const isGrid = (page: string) => settings.views?.[page] === 'grid';
  const setGridFor = (page: string) => (g: boolean) => setSettings(cur => {
    const n = {...cur, views: {...cur.views, [page]: g ? 'grid' : 'list'} as Settings['views']};
    saveSettings(n);
    return n;
  });
  const volGrid = settings.volumeGrid;
  const setVolGrid = (v: boolean) => changeSettings({volumeGrid: v});
  const changeApp = (f: (a: AppState) => AppState) => {
    setApp(cur => {
      const n = f(cur);
      saveState(n);
      return n;
    });
  };

  // ---------- permissions: one card that asks for everything PurrinkShelf needs ----------
  const [perm, setPerm] = useState<{[p: string]: number}>({});
  const [permOpen, setPermOpen] = useState(false);
  // what was picked in Supernote's question this time: 1 = this time only, 2 = always (Supernote can only say allowed or not)
  const [permChoice, setPermChoice] = useState<{[p: string]: number}>({});
  const saveWarned = useRef(false);
  async function allowAll() {
    const picked: {[p: string]: number} = {...permChoice};
    for (const p of PERMS) {
      if ((perm[p.id] || 0) >= 1 && picked[p.id] !== 1) continue; // already allowed: don't make Supernote ask again
      try {
        picked[p.id] = Number(await PluginManager.requestPermission(p.id, `PurrinkShelf needs this to ${p.why.toLowerCase()}.`));
      } catch (e) {}
    }
    setPermChoice(picked);
    const r = await permStatus();
    setPerm(r);
    log('permissions after asking', r, picked);
    if (Object.values(r).every(v => v >= 1)) {
      // "this time only" works for now, but the card stays to say Supernote will ask again
      if (!PERMS.some(p => picked[p.id] === 1)) setPermOpen(false);
      await loadAll();
    }
  }

  useEffect(() => {
    (async () => {
      log('PurrinkShelf started', hasNative() ? 'native ok' : 'NO NATIVE MODULE');
      const pr = await permStatus();
      setPerm(pr);
      log('permissions', pr);
      if (Object.values(pr).some(v => v < 1)) setPermOpen(true); // one PurrinkShelf card asks for all of them
      // a fresh install: bring everything back from the backup file, if there is one
      if (!(await isSetUp())) {
        const bk = await readBackup(DEFAULT_BACKUP_DIR);
        if (bk) await restoreFrom(bk, DEFAULT_BACKUP_DIR);
      }
      await loadAll();
      ready.current = true;
    })();
    // Supernote's own settings entry for PurrinkShelf opens the settings sheet
    return on('settings', () => setShowSettings(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadAll() {
    setSettings(await loadSettings());
    setApp(await loadState());
    const l = await loadLibraries();
    // what was found last time shows at once; each library then refreshes quietly
    const cached: {[p: string]: {books: Book[]; meta: MetaStore}} = {};
    for (const x of l) {
      const c = await loadCache(x.path);
      if (c) cached[x.path] = c;
    }
    setLibData(d => ({...d, ...cached}));
    setLibs(l);
  }
  async function restoreFromFolder(dir: string) {
    const bk = await readBackup(dir);
    if (!bk) {
      setMessage(`There's no "${BACKUP_NAME}" in that folder.`);
      return false;
    }
    ready.current = false;
    await restoreFrom(bk, dir);
    await loadAll();
    if (lib) {
      const c = await loadCache(lib.path);
      const m = await loadMeta(lib.path);
      if (c) setBooks(c.books);
      setMeta(m);
    }
    ready.current = true;
    return true;
  }

  // ---------- backup file (Document/PurrinkShelf by default): everything PurrinkShelf wrote ----------
  const ready = useRef(false); // never write a backup before the saved data has been read
  const indexReadyRef = useRef(false);
  const [lastBackup, setLastBackup] = useState<number | null>(null);
  async function restoreFrom(bk: Backup, dir: string) {
    log('restore from backup', dir, new Date(bk.savedAt).toISOString());
    // merged with whatever is there now, so restoring never loses anything
    const curLibs = await loadLibraries();
    await saveLibraries([...curLibs, ...bk.libraries.filter(l => !curLibs.some(c => c.path === l.path))]);
    if (!curLibs.length) await saveSettings({...DEFAULT_SETTINGS, ...bk.settings, backupDir: dir});
    const cur = await loadState();
    const uniq = (list: Snap[]) => list.filter((x, i) => list.findIndex(y => y.lib === x.lib && y.key === x.key) === i);
    const bs = bk.state || EMPTY_STATE;
    await saveState({
      ...bs,
      ...cur,
      recent: uniq([...cur.recent, ...(bs.recent || [])]).slice(0, 12),
      bookmarks: uniq([...cur.bookmarks, ...(bs.bookmarks || [])]),
      searches: Array.from(new Set([...cur.searches, ...(bs.searches || [])])).slice(0, 6),
      knownRoots: Array.from(new Set([...(cur.knownRoots || []), ...(bs.knownRoots || [])])),
    });
    for (const l of bk.libraries) if (bk.metas?.[l.path]) await restoreMeta(l.path, bk.metas[l.path]);
    say(`Restored ${bk.libraries.length} librar${bk.libraries.length === 1 ? 'y' : 'ies'} and their details from the backup (${new Date(bk.savedAt).toLocaleDateString()})`);
  }
  const backupTimer = useRef<any>(null);
  const backupNow = async () => {
    const metas: {[p: string]: MetaStore} = {};
    for (const l of libs) {
      const d = l.path === lib?.path ? {meta} : libData[l.path];
      if (d) metas[l.path] = d.meta;
    }
    const ok = await writeBackup(settings.backupDir || DEFAULT_BACKUP_DIR, {libraries: libs, settings, state: app, metas});
    if (ok) setLastBackup(Date.now());
    if (indexReadyRef.current) await syncSheet().catch(e => log('sheet failed', String(e)));
    else log('backup failed', settings.backupDir);
    return ok;
  };

  const metaOf = (b: Book): Meta => meta.books[b.key] || {};
  setDashAuthor(settings.dashAuthor !== false);
  CAT = !!settings.cats;
  SKETCH = settings.look === 'drawn';
  setCustomStates(settings.customStates);
  const titleOf = (b: Book) => shownTitle(b, metaOf(b));

  const lastBase = useRef<Screen>({kind: 'home'});
  const beforeHelp = useRef<Screen>({kind: 'home'}); // the page How to use was opened from // the page under a card (Data and storage)
  const libRef = useRef<Lib | null>(null);
  libRef.current = lib;
  async function openLibrary(l: Lib, then?: Screen, filter?: TagState) {
    log('open library', l.path);
    setLib(l);
    libRef.current = l;
    coverCache.current = {};
    setCovers({});
    setTags(filter || {});
    setCat(null);
    setPage(1);
    // show what PurrinkShelf saw last time straight away, then look for changes quietly
    const have = libDataRef.current[l.path] || libData[l.path] || (await loadCache(l.path));
    setBooks(have?.books || []);
    metaRef.current = have?.meta || {version: 1, books: {}};
    setMeta(metaRef.current);
    setScreen(then || {kind: 'library'});
    changeApp(a => ({...a, lastLib: l.path}));
    if (Date.now() - (lastScanAt.current[l.path] || 0) > 60000) quietScan(l);
  }

  // ---------- scanning: find every book, notice what's new (like a game list refresh) ----------
  const raws = useRef<{[path: string]: Book[]}>({});
  const lastScanAt = useRef<{[path: string]: number}>({});
  /** turn a raw scan into books (series, combined books) and compare with last time */
  async function settle(l: Lib, raw: Book[], m0: MetaStore) {
    const bs = arrange(l.path, raw, m0);
    const r = reconcile(l.path, bs, m0, settingsRef.current.missing);
    await saveMeta(l.path, r.meta, bs);
    if (r.relinked.length) {
      const map = Object.fromEntries(r.relinked);
      const fix = (list: Snap[]) => list.map(x => (x.lib === l.path && map[x.key] ? {...x, key: map[x.key]} : x));
      changeApp(a => ({...a, recent: fix(a.recent), bookmarks: fix(a.bookmarks)}));
      log('reconnected', r.relinked);
    }
    setLibData(d => ({...d, [l.path]: {books: bs, meta: r.meta}}));
    if (libRef.current?.path === l.path) {
      setBooks(bs);
      setMeta(r.meta);
      metaRef.current = r.meta;
    }
    setTimeout(() => probeEpubs(l, bs, r.meta).catch(e => log('epub details failed', String(e))).finally(() => { wishesArrived(l, bs); readBookLists(l, bs).catch(e => log('book list failed', String(e))).finally(() => probeAo3(l, bs).catch(e => log('ao3 failed', String(e))).finally(() => calRef.current(l, bs, false))); }), 300);
    return {...r, books: bs};
  }
  // ---------- Calibre: _Library Data/calibre.csv comes from the helper on the computer; supernote-changes.csv goes back ----------
  const calRef = useRef<(l: Lib, bs: Book[], force: boolean) => Promise<number>>(async () => 0);
  calRef.current = (l, bs, force) => calibreLib(l, bs, force);
  /** where a library's calibre.csv is (the library folder, or one of its top folders) */
  async function calibreCsv(l: Lib): Promise<Entry | null> {
    const top = await listDir(l.path).catch(() => [] as Entry[]);
    for (const dir of [l.path, ...top.filter(e => e.isDir && !e.name.startsWith('_') && !e.name.startsWith('.')).map(e => e.path)]) {
      const e = (await listDir(`${dir}/_Library Data`).catch(() => [] as Entry[])).find(x => x.name.toLowerCase() === 'calibre.csv');
      if (e) return e;
    }
    return null;
  }
  const metaFor = (l: Lib) => (l.path === libRef.current?.path ? metaRef.current : libDataRef.current[l.path]?.meta);
  async function putMeta(l: Lib, bs: Book[], next: MetaStore) {
    await saveMeta(l.path, next, bs);
    libDataRef.current = {...libDataRef.current, [l.path]: {books: bs, meta: next}};
    setLibData(d => ({...d, [l.path]: {books: bs, meta: next}}));
    if (l.path === libRef.current?.path) { metaRef.current = next; setMeta(next); }
  }
  /** read Calibre's side; returns how many books need a choice */
  async function calibreLib(l: Lib, bs: Book[], force: boolean): Promise<number> {
    const e = await calibreCsv(l);
    const cur0 = metaFor(l);
    if (!e || !cur0) return 0;
    if (!force && cur0.calibre?.[e.path] === e.mtime) { await calibreExport(l, cur0, bs, e.path); return 0; } // nothing new from Calibre; still send what changed here
    const rows = parseTable((await readText(e.path)) || '');
    const col = (r: {[h: string]: string}, n: string) => { const k = Object.keys(r).find(h => h.toLowerCase().replace(/\s+/g, '_') === n); return k ? (r[k] || '').trim() : ''; };
    const books2 = {...cur0.books};
    let filled = 0, waiting = 0, matched = 0;
    for (const r of rows) {
      const id = col(r, 'calibre_id') || col(r, 'id');
      const title = col(r, 'title');
      if (!id && !title) continue;
      const fileNames = col(r, 'files').split(/\s*[;|]\s*/).filter(Boolean).map(f => norm(f.split(/[\\/]/).pop() || ''));
      let b = bs.find(x => id && books2[x.key]?.calibre?.id === id);
      if (!b && title) b = bs.find(x => !books2[x.key]?.calibre?.id && (norm(shownTitle(x, books2[x.key])) === norm(title) || norm(x.fileTitle) === norm(title)));
      if (!b && fileNames.length) b = bs.find(x => !books2[x.key]?.calibre?.id && fileNames.includes(norm(x.fileTitle)));
      if (!b || b.missing) continue;
      matched++;
      let m: Meta = {...books2[b.key]};
      const c = {...(m.calibre || {})};
      const base = {...(c.base || {})};
      const pending = {...(c.pending || {})};
      const decided = {...(c.decided || {})};
      const theirsOf: {[f in CalField]: string} = {
        title, author: col(r, 'author') || col(r, 'authors'), description: col(r, 'description') || col(r, 'comments'),
        genres: col(r, 'genres') || col(r, 'genre'), tags: col(r, 'tags'), series: col(r, 'series'), language: col(r, 'language') || col(r, 'languages'),
      };
      // a book in volumes is a series of the same name in Calibre (one Calibre book per volume): not a series of its own
      if (theirsOf.series.toLowerCase().startsWith(title.toLowerCase() + ' #') && b.files.length > 1) theirsOf.series = '';
      for (const {id: f} of CAL_FIELDS) {
        const theirs = theirsOf[f];
        const mine = calValue(b, m, f);
        const was = base[f];
        const calChanged = was === undefined ? true : !calSame(f, theirs, was);
        const snChanged = was === undefined ? true : !calSame(f, mine, was);
        if (calChanged) delete decided[f]; // a new Calibre version: the old choice is done with
        if (!calChanged || !theirs) {
          // nothing new from Calibre (or Calibre has nothing): yours goes back to Calibre if different
        } else if (!mine || !snChanged) {
          if (!calSame(f, mine, theirs)) { m = {...m, ...calPatch(f, theirs)}; filled++; }
          delete pending[f];
        } else if (!calSame(f, mine, theirs)) pending[f] = theirs; // changed in both places: you choose
        else delete pending[f];
        base[f] = theirs;
      }
      if (Object.keys(pending).length) waiting++;
      books2[b.key] = {...m, calibre: {id: id || c.id, base, pending, decided}};
    }
    const next: MetaStore = {...cur0, books: books2, calibre: {...(cur0.calibre || {}), [e.path]: e.mtime || Date.now()}};
    await putMeta(l, bs, next);
    await calibreExport(l, next, bs, e.path);
    changeApp(a => ({...a, calibreAt: Date.now()}));
    log('calibre', rows.length, 'rows', matched, 'matched', filled, 'filled', waiting, 'waiting');
    if (filled || waiting) say(`${l.name}: ${filled ? `${filled} change${filled === 1 ? '' : 's'} from Calibre` : ''}${filled && waiting ? ', ' : ''}${waiting ? `${waiting} book${waiting === 1 ? '' : 's'} changed in both places: choose in Settings › Calibre` : ''}`);
    return waiting;
  }
  /** what is different here from Calibre (and not waiting for a choice) goes to supernote-changes.csv for the helper */
  async function calibreExport(l: Lib, ms: MetaStore, bs: Book[], csvPath?: string) {
    const at = csvPath || (await calibreCsv(l))?.path;
    if (!at) return;
    const q = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const lines = ['calibre_id,title,field,value'];
    for (const b of bs) {
      const m = ms.books[b.key];
      const c = m?.calibre;
      if (!c?.id || b.missing) continue;
      for (const {id: f} of CAL_FIELDS) {
        if (c.pending?.[f] !== undefined) continue;
        const mine = calValue(b, m, f);
        if (mine && !calSame(f, mine, c.base?.[f] || '')) lines.push([c.id, shownTitle(b, m), f, mine].map(q).join(','));
      }
    }
    // books that are here but not in Calibre: the helper adds the files (volumes as a series), then their details
    const root = at.replace(/\/_Library Data\/calibre\.csv$/i, '');
    if (settings.calibreAdd) for (const b of bs) {
      const m = ms.books[b.key] || {};
      if (m.calibre?.id || b.missing || b.ext === 'paper' || m.paper) continue;
      const files = b.files.filter(f => f.startsWith(root + '/') && CALIBRE_EXT.test(f));
      if (!files.length) continue;
      const id = 'new:' + b.key;
      lines.push([id, shownTitle(b, m), 'add', files.map(f => f.slice(root.length + 1)).join('|')].map(q).join(','));
      for (const {id: f} of CAL_FIELDS) {
        if (f === 'series' && files.length > 1) continue; // volumes become a series of their own
        const v = calValue(b, m, f);
        if (v) lines.push([id, shownTitle(b, m), f, v].map(q).join(','));
      }
    }
    await writeText(at.replace(/calibre\.csv$/i, 'supernote-changes.csv'), lines.join('\r\n') + '\r\n');
  }
  async function syncCalibre(force: boolean) {
    let waiting = 0, any = false;
    for (const l of libs) {
      const d = l.path === lib?.path ? {books, meta: metaRef.current} : libDataRef.current[l.path];
      if (!d) continue;
      if (await calibreCsv(l)) any = true;
      waiting += await calibreLib(l, d.books, force);
    }
    if (!any) say('No calibre.csv yet. Run the helper on your computer first (Settings › Calibre).');
    else if (!waiting) say('Calibre: everything is in step.');
  }
  /** your choice for one field of one book; can be changed again until the next sync */
  async function calDecide(l: Lib, key: string, f: CalField, use: 'sn' | 'cal') {
    const d = l.path === lib?.path ? {books, meta: metaRef.current} : libDataRef.current[l.path];
    if (!d) return;
    const b = d.books.find(x => x.key === key);
    const m = d.meta.books[key];
    if (!b || !m?.calibre) return;
    const c = m.calibre;
    const pend = c.pending?.[f];
    const was = c.decided?.[f];
    const sn = pend !== undefined ? calValue(b, m, f) : was?.sn ?? calValue(b, m, f);
    const cal = pend !== undefined ? pend : was?.cal ?? c.base?.[f] ?? '';
    const pending = {...(c.pending || {})};
    delete pending[f];
    const next: Meta = {...m, ...calPatch(f, use === 'cal' ? cal : sn), calibre: {...c, pending, decided: {...(c.decided || {}), [f]: {sn, cal, use, at: Date.now()}}}};
    const ms: MetaStore = {...d.meta, books: {...d.meta.books, [key]: next}};
    await putMeta(l, d.books, ms);
    await calibreExport(l, ms, d.books);
  }
  const [calOpen, setCalOpen] = useState<null | {kind: 'list'} | {kind: 'book'; lib: string; key: string; f?: CalField}>(null);
  /** AO3 downloads: read the work's tags from its first page (once per book); fills empty details too, never overwrites yours */
  async function probeAo3(l: Lib, bs: Book[]) {
    const cur0 = l.path === libRef.current?.path ? metaRef.current : libDataRef.current[l.path]?.meta;
    if (!cur0) return;
    const todo = bs.filter(b => !b.missing && /\.epub$/i.test(b.files[0] || '') && !cur0.books[b.key]?.ao3Seen);
    if (!todo.length) return;
    const patches: {[k: string]: Meta} = {};
    let found = 0;
    for (const b of todo) {
      await loadContents(b.files[0]);
      const w = parseAo3(FIRSTS[b.files[0]] || '');
      const m = cur0.books[b.key] || {};
      const p: Meta = {ao3Seen: true};
      if (w) {
        found++;
        p.ao3 = {url: w.url, rating: w.rating, warnings: w.warnings, categories: w.categories, fandoms: w.fandoms, ships: w.ships, characters: w.characters, tags: w.tags, words: w.words, chapters: w.chapters, complete: w.complete, author: w.author};
        if (!m.author && w.author) p.author = w.author;
        if (!m.description && w.summary) p.description = w.summary.slice(0, 10000);
        if (!m.language && w.language) p.language = w.language;
        if (!m.status && w.chapters) p.status = `${w.chapters} chapters${w.complete ? ' (Completed)' : ''}`;
        if (!m.seriesName && w.series) { p.seriesName = w.series; p.seriesNo = w.seriesNo; }
        if (!m.length && w.words) p.length = {words: w.words, cjk: 0};
      }
      patches[b.key] = p;
    }
    const cur = l.path === libRef.current?.path ? metaRef.current : libDataRef.current[l.path]?.meta || cur0;
    const next: MetaStore = {...cur, books: {...cur.books}};
    Object.entries(patches).forEach(([k, p]) => (next.books[k] = {...next.books[k], ...p}));
    await saveMeta(l.path, next, bs);
    libDataRef.current = {...libDataRef.current, [l.path]: {books: bs, meta: next}};
    setLibData(d => ({...d, [l.path]: {books: bs, meta: next}}));
    if (l.path === libRef.current?.path) { metaRef.current = next; setMeta(next); }
    log('ao3', todo.length, 'looked at', found, 'found');
    if (found) say(`${l.name}: found ${found} AO3 work${found === 1 ? '' : 's'}, with their fandoms, ships and tags`);
  }
  /** a description earlier versions cut at 2,000 letters, while the book has the whole of it */
const cutShort = (have?: string, full?: string) => !!have && have.length === 2000 && !!full && full.length > 2000 && full.replace(/\s+/g, ' ').startsWith(have.replace(/\s+/g, ' ').slice(0, 300));
  /** fill empty details from what is written inside each EPUB (author, description, language); never overwrites yours */
  const probing = useRef(false);
  async function probeEpubs(l: Lib, bs: Book[], m0: MetaStore) {
    if (probing.current) return;
    probing.current = true;
    try {
      // new books, and descriptions earlier versions cut at 2,000 letters (read once more in full)
      const todo = bs.filter(b => !b.missing && b.ext !== 'paper' && (!m0.books[b.key]?.probed || (b.ext === 'epub' && !m0.books[b.key]?.infoRead) || (m0.books[b.key]?.description?.length === 2000 && !m0.books[b.key]?.descFixed))).slice(0, 40);
      if (!todo.length) return;
      const patches: {[k: string]: Meta} = {};
      const dirs: {[d: string]: string[]} = {};
      let calibre = 0;
      for (const b of todo) {
        const m = m0.books[b.key] || {};
        const p: Meta = {probed: true, ...(m.description?.length === 2000 ? {descFixed: true} : {})};
        // Calibre keeps metadata.opf and cover.jpg next to each book: series, tags, rating, cover
        const dir = b.files[0].slice(0, b.files[0].lastIndexOf('/'));
        if (!dirs[dir]) dirs[dir] = (await listDir(dir).catch(() => [] as Entry[])).map(e => e.name.toLowerCase());
        if (dirs[dir].includes('metadata.opf')) {
          const txt = await readText(`${dir}/metadata.opf`);
          if (txt) {
            const c = parseOpf(txt);
            calibre++;
            if (!m.author && c.author && !splitDash(b.fileTitle)) p.author = c.author;
            if (!m.title && c.title && c.title !== shownTitle(b)) p.title = c.title;
            if (!m.description && c.description && c.description.length > 20) p.description = c.description.slice(0, 10000);
            else if (cutShort(m.description, c.description)) p.description = c.description!.slice(0, 10000);
            if (!m.language && c.language) p.language = c.language;
            if (!m.seriesName && c.series) { p.seriesName = c.series; p.seriesNo = c.seriesNo; }
            if (!m.tags?.length && c.subjects.length) p.tags = c.subjects.slice(0, 30);
            if (c.rating && !(m.notes || []).some(n => n.rating)) p.notes = [...(m.notes || []), {id: 'cal' + Date.now().toString(36), title: 'Rated in Calibre', text: '', color: 'paper' as NoteColor, at: Date.now(), rating: c.rating}].slice(0, MAX_NOTES);
            if (!m.cover && dirs[dir].includes('cover.jpg')) p.cover = `${dir}/cover.jpg`;
          }
        }
        if (b.ext === 'epub') {
          const em = await epubMeta(b.files[0]);
          if (em) {
            const has = {...m, ...p};
            if (!has.author && em.author && !splitDash(b.fileTitle)) p.author = em.author;
            if (!has.description && em.description && em.description.length > 20) p.description = em.description.slice(0, 10000);
            else if (cutShort(has.description, em.description)) p.description = em.description!.slice(0, 10000);
            if (!has.language && em.language) p.language = em.language;
            if (!has.seriesName && em.series) { p.seriesName = em.series; p.seriesNo = em.seriesNo; }
          }
          // like Calibre: the book's subjects, and the information page before chapter 1 (genres, tags, status, summary)
          p.infoRead = true;
          await loadContents(b.files[0]);
          const info = parseBookInfo(FIRSTS[b.files[0]] || '');
          const has = {...m, ...p};
          const subjects = (em?.subjects || []).flatMap(x => x.split(/\s*[,;]\s*/)).map(x => x.trim()).filter(x => x && x.length <= 40);
          const genres = Array.from(new Set([...info.genres, ...subjects.filter(isGenre)]));
          const tags = Array.from(new Set([...info.tags, ...subjects.filter(x => !isGenre(x))])).filter(t => !genres.includes(t));
          if (!has.genres?.length && genres.length) p.genres = genres.slice(0, 20);
          if (!has.tags?.length && tags.length) p.tags = tags.slice(0, 60);
          if (!has.description && info.description && info.description.length > 20) p.description = info.description;
          // the book's own description often starts with the site's leftovers ("Chapters: 94 + 6 … Status … Raw /// Novel Updates"):
          // when what we have is just that, and the information page has the clean summary inside it, use the clean one
          else if (has.description && em?.description && info.description) {
            const flat = (x: string) => x.replace(/\s+/g, ' ').trim();
            if (flat(has.description) === flat(em.description.slice(0, 10000)) && flat(has.description).includes(flat(info.description).slice(0, 60)) && flat(info.description).length < flat(has.description).length) p.description = info.description;
          }
          if (!has.status && info.status) p.status = info.status;
          if (!has.author && info.author && !splitDash(b.fileTitle)) p.author = info.author;
          // every volume counts towards the length
          let words = em?.words || 0, cjk = em?.cjk || 0;
          for (const f of b.files.slice(1, 60)) {
            const x = await epubMeta(f);
            words += x?.words || 0;
            cjk += x?.cjk || 0;
          }
          if (words + cjk > 0) p.length = {words, cjk};
        }
        patches[b.key] = p;
      }
      const cur = l.path === libRef.current?.path ? metaRef.current : libDataRef.current[l.path]?.meta || m0;
      const next: MetaStore = {...cur, books: {...cur.books}};
      Object.entries(patches).forEach(([k, p]) => (next.books[k] = {...next.books[k], ...p}));
      await saveMeta(l.path, next, bs);
      setLibData(d => ({...d, [l.path]: {books: bs, meta: next}}));
      if (l.path === libRef.current?.path) { metaRef.current = next; setMeta(next); }
      const got = Object.values(patches).filter(p => p.author || p.description || p.seriesName || p.tags || p.cover).length;
      log('book details', todo.length, 'looked at', got, 'filled', calibre, 'from Calibre');
      if (got) say(`${l.name}: filled in ${got} book${got === 1 ? '' : 's'} from ${calibre ? 'Calibre and ' : ''}their EPUB details`);
    } finally {
      probing.current = false;
    }
  }
  /**
   * A book list made on a computer: "_Library Data/library.csv" in the library (or in one of its top folders),
   * with columns like title, author, origin or language, genres, tags, summary or description, and files
   * (the book's path inside that folder). It fills empty details and adds missing genres and tags, once per change of the file.
   */
  async function readBookLists(l: Lib, bs: Book[], force = false) {
    const top = await listDir(l.path).catch(() => [] as Entry[]);
    const spots = [l.path, ...top.filter(e => e.isDir && !e.name.startsWith('_') && !e.name.startsWith('.')).map(e => e.path)];
    const cur0 = l.path === libRef.current?.path ? metaRef.current : libDataRef.current[l.path]?.meta;
    if (!cur0) return;
    const patches: {[k: string]: Meta} = {};
    const stamps: {[p: string]: number} = {};
    let rowsSeen = 0;
    for (const dir of spots) {
      const csvDir = `${dir}/_Library Data`;
      const e = (await listDir(csvDir).catch(() => [] as Entry[])).find(x => x.name.toLowerCase() === 'library.csv');
      if (!e) continue;
      if (!force && (cur0.lists || {})[e.path] === e.mtime) continue;
      stamps[e.path] = e.mtime || Date.now();
      const rows = parseTable((await readText(e.path)) || '');
      const col = (r: {[h: string]: string}, ...names: string[]) => {
        for (const n of names) { const k = Object.keys(r).find(h => h.toLowerCase() === n); if (k && r[k]) return r[k].trim(); }
        return '';
      };
      const items = (v: string) => v.split(/[;,|]/).map(x => x.trim()).filter(Boolean);
      for (const r of rows) {
        rowsSeen++;
        const rels = col(r, 'files', 'file', 'path').split(/[;|]/).map(x => x.trim()).filter(Boolean).map(f => f.replace(/\\/g, '/').replace(/^\/+/, ''));
        const title = col(r, 'title', 'name');
        let b = rels.length ? bs.find(x => x.files.some(f => rels.some(rel => f === `${dir}/${rel}` || f.endsWith('/' + rel)))) : undefined;
        if (!b && title) b = bs.find(x => norm(shownTitle(x, cur0.books[x.key])) === norm(title) || norm(x.fileTitle) === norm(title));
        if (!b || b.missing) continue;
        const m = {...(cur0.books[b.key] || {}), ...(patches[b.key] || {})};
        const p: Meta = {...(patches[b.key] || {})};
        const genres = items(col(r, 'genres', 'genre'));
        const tags = items(col(r, 'tags', 'tag'));
        const addNew = (have: string[] | undefined, more: string[]) => {
          const h = have || [];
          const extra = more.filter(x => !h.some(y => y.toLowerCase() === x.toLowerCase()));
          return extra.length ? [...h, ...extra] : null;
        };
        const g = addNew(m.genres, genres); if (g) p.genres = g;
        const t = addNew(m.tags, tags); if (t) p.tags = t;
        const desc = col(r, 'summary', 'description');
        if (!m.description && desc) p.description = desc.slice(0, 4000);
        const au = col(r, 'author', 'authors');
        if (!m.author && au && !authorOf(b, m)) p.author = au;
        const lang = col(r, 'language', 'origin');
        if (!m.language && lang) p.language = lang;
        if (!m.title && title && norm(title) !== norm(b.fileTitle) && title !== shownTitle(b, m)) p.title = title;
        if (Object.keys(p).length) patches[b.key] = p;
      }
    }
    if (!Object.keys(stamps).length) return;
    const cur = l.path === libRef.current?.path ? metaRef.current : libDataRef.current[l.path]?.meta || cur0;
    const next: MetaStore = {...cur, books: {...cur.books}, lists: {...(cur.lists || {}), ...stamps}};
    Object.entries(patches).forEach(([k, p]) => (next.books[k] = {...next.books[k], ...p}));
    await saveMeta(l.path, next, bs);
    setLibData(d => ({...d, [l.path]: {books: bs, meta: next}}));
    if (l.path === libRef.current?.path) { metaRef.current = next; setMeta(next); }
    const n = Object.keys(patches).length;
    log('book list', l.name, rowsSeen, 'rows', n, 'books filled');
    if (n || force) say(n ? `${l.name}: filled in ${n} book${n === 1 ? '' : 's'} from your book list (_Library Data › library.csv)` : `${l.name}: the book list has nothing new`);
  }
  /** books from the wishlist that have now turned up in a library */
  const wishRef = useRef<(l: Lib, bs: Book[]) => void>(() => {});
  const wishesArrived = (l: Lib, bs: Book[]) => wishRef.current(l, bs);
  const wishBack = useRef<Screen>({kind: 'profile'});

  async function scanLib(l: Lib) {
    setScanning(x => ({...x, [l.path]: true}));
    lastScanAt.current[l.path] = Date.now();
    try {
      const [raw, m0] = await Promise.all([scanLibrary(l.path, l.exclude), loadMeta(l.path)]);
      if (!raw.length && !(await listDir(l.path)).length) {
        // the folder isn't there (card out?): keep everything as it was
        log('library offline', l.path);
        return null;
      }
      raws.current[l.path] = raw;
      const r = await settle(l, raw, m0);
      if (r.added.length || r.removed) log('scan', l.name, '+' + r.added.length, '-' + r.removed);
      return r;
    } finally {
      setScanning(x => ({...x, [l.path]: false}));
    }
  }
  async function quietScan(l: Lib) {
    try {
      const r = await scanLib(l);
      if (r && r.added.length) say(`${r.added.length} new book${r.added.length === 1 ? '' : 's'} in ${l.name}`);
    } catch (e) {
      log('scan failed', l.path, String(e));
    }
  }
  async function refreshAll(only?: Lib) {
    const list = only ? [only] : libs;
    if (!list.length) return;
    say(only ? `Checking ${only.name} for new books` : 'Checking your libraries for new books');
    const lines: string[] = [];
    try {
      for (const l of list) {
        const r = await scanLib(l);
        if (!r) { lines.push(`${l.name}: not found (is the card in?)`); continue; }
        const extra = [r.added.length ? `${r.added.length} new` : '', r.removed ? `${r.removed} gone` : '', r.missingCount ? `${r.missingCount} missing link${r.missingCount === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
        lines.push(`${l.name}: ${r.books.length} books${extra ? ', ' + extra : ''}`);
      }
    } catch (e) {
      reportError(e, 'Refreshing');
    }
    say(lines.join('  ·  '));
  }
  /** change how files are combined into books, then show the result at once */
  async function regroup(l: Lib, change: (m: MetaStore) => MetaStore) {
    const d = l.path === lib?.path ? {meta} : libData[l.path];
    const m = change(d?.meta || (await loadMeta(l.path)));
    const raw = raws.current[l.path];
    if (raw) await settle(l, raw, m);
    else {
      await saveMeta(l.path, m);
      await scanLib(l);
    }
  }
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const markSeen = (b: Book) => {
    const cur = metaRef.current;
    if (!lib || !cur.newKeys?.includes(b.key)) return;
    const m = {...cur, newKeys: cur.newKeys.filter(k => k !== b.key)};
    metaRef.current = m;
    setMeta(m);
    setLibData(d => ({...d, [lib.path]: {books, meta: m}}));
    saveMeta(lib.path, m);
  };
  async function markAllSeen() {
    for (const l of libs) {
      const d = l.path === lib?.path ? {books, meta} : libData[l.path];
      if (!d?.meta.newKeys?.length) continue;
      const m = {...d.meta, newKeys: []};
      await saveMeta(l.path, m);
      setLibData(x => ({...x, [l.path]: {books: d.books, meta: m}}));
      if (l.path === lib?.path) setMeta(m);
    }
  }

  // storage roots PurrinkShelf has already seen (from libraries and books picked with Supernote's picker)
  const rootOf = (p: string) => (p.match(/^\/storage\/(?!emulated|self)[^/]+/) || [])[0];
  const knownRoots = Array.from(new Set([...(app.knownRoots || []), ...libs.map(l => rootOf(l.path))].filter(Boolean) as string[]));

  // ---------- adding a library: choose the folder (like adding a game folder) ----------
  function addLibrary() {
    setScreen({kind: 'browse', path: null});
  }
  // or: pick any book with Supernote's own file picker, then choose the folder above it
  async function addFromBook() {
    log('add library: system picker');
    try {
      const r: any = await FileSelector.selectFile({
        selectType: 1,
        suffixList: ['epub', 'pdf', 'cbz', 'fb2', 'xps', 'mobi', 'txt'],
        maxNum: 1,
        title: 'Pick any book in your library',
        ...(knownRoots[0] ? {needSelectFolder: knownRoots[0]} : {}),
        rightButtonText: 'OK',
      });
      const list: any[] = Array.isArray(r) ? r : r?.result || [];
      log('picker returned', list);
      if (list.length) {
        const root = rootOf(String(list[0]));
        if (root && !(app.knownRoots || []).includes(root)) changeApp(a => ({...a, knownRoots: [...(a.knownRoots || []), root]}));
        setScreen({kind: 'pickroot', file: String(list[0])});
      }
    } catch (e) {
      log('picker failed', e);
      setScreen({kind: 'browse', path: null}); // fall back to PurrinkShelf's own folder list
    }
  }
  async function useFolder(p: string) {
    try {
      log('use folder', p);
      const name = p === '/storage/emulated/0' ? 'Supernote' : /^\/storage\/[^/]+$/.test(p) ? 'SD card' : p.split('/').filter(Boolean).pop() || 'Library';
      const n = [...libs.filter(x => x.path !== p), {name, path: p}];
      setLibs(n);
      await saveLibraries(n);
      await openLibrary({name, path: p});
    } catch (e) {
      reportError(e, 'Adding the library');
    }
  }

  // ---------- every library at once (Home, search, Newly added, genres) ----------
  type LibData = {[path: string]: {books: Book[]; meta: MetaStore}};
  const [libData, setLibDataRaw] = useState<LibData>({});
  // the latest copy, for work that finishes later (scans, EPUB details, imports) and must not save an old one
  const libDataRef = useRef<LibData>({});
  const setLibData = (f: LibData | ((d: LibData) => LibData)) =>
    setLibDataRaw(d => {
      const n = typeof f === 'function' ? f(d) : f;
      libDataRef.current = n;
      return n;
    });
  useEffect(() => {
    if (!ready.current) return;
    clearTimeout(backupTimer.current);
    backupTimer.current = setTimeout(backupNow, 4000);
  }, [libs, settings, app, libData, meta]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true;
    (async () => {
      for (const l of libs) {
        if (!alive) return;
        if (Date.now() - (lastScanAt.current[l.path] || 0) < 60000) continue;
        await quietScan(l);
      }
    })();
    return () => {
      alive = false;
    };
  }, [libs]); // eslint-disable-line react-hooks/exhaustive-deps
  // books whose file disappeared (their details are kept until the file is back)
  const missingHere = useMemo(() => (settings.missing === 'flag' ? missingBooks(meta) : []), [meta, settings.missing]);
  const shelf = useMemo(() => [...books, ...missingHere], [books, missingHere]);
  const index: Found[] = useMemo(
    () =>
      libs.flatMap(l => {
        const d = l.path === lib?.path && books.length ? {books, meta} : libData[l.path];
        return d ? d.books.map(b => ({lib: l, book: b, meta: d.meta.books[b.key] || {}, isNew: !!d.meta.newKeys?.includes(b.key)})) : [];
      }),
    [libs, lib, books, meta, libData],
  );
  const calItems = index.filter(f => f.meta.calibre && (Object.keys(f.meta.calibre.pending || {}).length || Object.keys(f.meta.calibre.decided || {}).length));
  const calWaiting = calItems.filter(f => Object.keys(f.meta.calibre!.pending || {}).length);
  const calDecided = calItems.filter(f => !Object.keys(f.meta.calibre!.pending || {}).length);

  // ---------- the book details sheet (Document/PurrinkShelf/PurrinkShelf books.xlsx), filled in on a computer ----------
  const sheetPath = `${DEFAULT_BACKUP_DIR}/${XLSX_NAME}`;
  const csvPath = `${DEFAULT_BACKUP_DIR}/${SHEET_NAME}`;
  const sheetMtime = async () => (await listDir(DEFAULT_BACKUP_DIR)).find(e => e.name === XLSX_NAME)?.mtime || 0;
  const csvMtime = async () => (await listDir(DEFAULT_BACKUP_DIR)).find(e => e.name === SHEET_NAME)?.mtime || 0;
  const N_CAT = 3, N_GENRE = 4, N_TAG = 8, N_COL = 3, N_RULE = 4, N_WARN = 3;
  const nums = (base: string, n: number) => Array.from({length: n}, (_, i) => `${base} ${i + 1}`);
  const BOOK_HEAD = ['Title', 'Author', 'Library', 'Folder', 'File', ...nums('Category', N_CAT), ...nums('Genre', N_GENRE), ...nums('Tag', N_TAG), ...nums('Warning', N_WARN), 'Series', 'Series no.', 'Language', 'Status', 'Completely translated', 'Reading', 'Favourite', 'Got it from', ...nums('Add to collection', N_COL), 'Description', 'ID'];
  const COLL_HEAD = ['Name', 'Match', ...Array.from({length: N_RULE}, (_, i) => [`Rule ${i + 1} check`, `Rule ${i + 1} is`, `Rule ${i + 1} value`]).flat(), 'ID'];
  /** n cells; anything beyond goes into the last one, separated by commas */
  const spread = (v: string[], n: number) => Array.from({length: n}, (_, i) => (i < n - 1 ? v[i] || '' : v.slice(n - 1).join(', ')));
  async function exportSheet(): Promise<boolean> {
    if (!index.length) return false;
    const uniq = (l: string[]) => Array.from(new Set(l.filter(Boolean))).sort((a, b) => a.localeCompare(b));
    const genres = uniq(index.flatMap(f => f.meta.genres || []));
    const tags = uniq(index.flatMap(f => f.meta.tags || []));
    const cats = uniq(index.flatMap(f => catsOf(f.book, f.meta)));
    const langs = uniq(['Chinese', 'Korean', 'Japanese', 'English', ...index.map(f => f.meta.language || '')]);
    const books = index.map(f => {
      const id = `${f.lib.path}|${f.book.key}`;
      return [
        shownTitle(f.book, f.meta),
        authorOf(f.book, f.meta) || '',
        f.lib.name,
        f.book.dir,
        (f.book.files[0] || '').split('/').pop() + (f.book.files.length > 1 ? ` (+${f.book.files.length - 1})` : ''),
        ...spread(catsOf(f.book, f.meta), N_CAT),
        ...spread(f.meta.genres || [], N_GENRE),
        ...spread(f.meta.tags || [], N_TAG),
        ...spread(f.meta.warnings || [], N_WARN),
        f.meta.seriesName || '',
        f.meta.seriesNo ? String(f.meta.seriesNo) : '',
        f.meta.language || '',
        f.meta.status || '',
        f.meta.translated || '',
        f.meta.reading ? readLabel(f.meta.reading.state) : '',
        f.meta.fav ? 'Yes' : '',
        f.meta.source || '',
        ...spread(collections.filter(c => c.add.includes(id)).map(c => c.name), N_COL),
        f.meta.description || '',
        id,
      ];
    });
    const colls = collections.map(c => [
      c.name,
      c.match === 'all' ? 'all rules fit' : 'any rule fits',
      ...Array.from({length: N_RULE}, (_, i) => {
        const r = c.rules[i];
        return r ? [RULE_FIELDS.find(x => x.id === r.field)?.label || r.field, r.op === 'has' ? 'is' : 'is not', r.value] : ['', '', ''];
      }).flat(),
      c.id,
    ]);
    const lists: {[h: string]: string} = {Author: 'Authors', Language: 'Languages', 'Completely translated': 'Yes / No', Reading: 'Reading', Favourite: 'Yes / No'};
    nums('Category', N_CAT).forEach(h => (lists[h] = 'Categories'));
    nums('Genre', N_GENRE).forEach(h => (lists[h] = 'Genres'));
    nums('Tag', N_TAG).forEach(h => (lists[h] = 'Tags'));
    nums('Warning', N_WARN).forEach(h => (lists[h] = 'Warnings'));
    lists.Series = 'Series';
    nums('Add to collection', N_COL).forEach(h => (lists[h] = 'Collections'));
    const cLists: {[h: string]: string} = {Match: 'Match'};
    for (let i = 1; i <= N_RULE; i++) Object.assign(cLists, {[`Rule ${i} check`]: 'Rule: check', [`Rule ${i} is`]: 'Rule: is', [`Rule ${i} value`]: 'Rule values'});
    const files = makeWorkbook(
      [
        {name: 'Books', headers: BOOK_HEAD, rows: books, lists, widths: BOOK_HEAD.map(h => (h === 'Title' ? 34 : h === 'Author' ? 20 : h === 'Description' ? 60 : h === 'ID' ? 12 : h === 'File' ? 26 : h === 'Folder' ? 22 : 15))},
        {name: 'Collections', headers: COLL_HEAD, rows: colls, lists: cLists, widths: COLL_HEAD.map(h => (h === 'Name' ? 24 : h === 'ID' ? 10 : 16))},
      ],
      [
        {name: 'Categories', values: cats},
        {name: 'Authors', values: uniq(index.map(f => authorOf(f.book, f.meta) || ''))},
        {name: 'Genres', values: genres},
        {name: 'Tags', values: tags},
        {name: 'Languages', values: langs},
        {name: 'Warnings', values: uniq(index.flatMap(f => f.meta.warnings || []))},
        {name: 'Series', values: uniq(index.map(f => f.meta.seriesName || ''))},
        {name: 'Reading', values: allStates().map(x => x.label)},
        {name: 'Yes / No', values: ['Yes', 'No']},
        {name: 'Collections', values: collections.map(c => c.name)},
        {name: 'Rule: check', values: RULE_FIELDS.map(x => x.label)},
        {name: 'Rule: is', values: ['is', 'is not']},
        {name: 'Match', values: ['all rules fit', 'any rule fits']},
        {name: 'Rule values', values: uniq([...allStates().map(x => x.label), 'No status', 'Yes', 'No', ...cats, ...genres, ...tags, ...langs, ...libs.map(l => l.name), ...index.map(f => authorOf(f.book, f.meta) || '')])},
      ],
    );
    const ok = await writeZip(sheetPath, files);
    if (ok) {
      const t = await sheetMtime();
      changeApp(a => ({...a, sheetAt: t || Date.now()}));
    } else log('sheet: could not write', sheetPath);
    return ok;
  }
  /** a list column: the numbered cells (Tag 1, Tag 2 …) or a single "Tags" cell; null = nothing filled in */
  const groupOf = (r: {[h: string]: string}, base: string, plural: string): string[] | null => {
    const cellsIn = Object.keys(r).filter(k => k === plural || new RegExp(`^${base} \\d+$`).test(k)).map(k => (r[k] || '').trim()).filter(Boolean);
    if (!cellsIn.length) return null;
    if (cellsIn.every(v => v === '-')) return [];
    return Array.from(new Set(cellsIn.filter(v => v !== '-').flatMap(v => cells(v))));
  };
  /** what one row changes: an empty cell changes nothing, "-" clears it */
  const rowPatch = (r: {[h: string]: string}, b: Book, old: Meta): Meta => {
    const p: Meta = {};
    const v = (k: string) => (r[k] ?? '').trim();
    const clear = (k: string) => v(k) === '-';
    if (v('Title') && v('Title') !== shownTitle(b, old)) p.title = clear('Title') || v('Title') === shownTitle(b, {}) ? undefined : v('Title');
    const cs = groupOf(r, 'Category', 'Categories');
    if (cs) p.categories = JSON.stringify(cs) === JSON.stringify(folderCats(b)) ? undefined : cs;
    const gs = groupOf(r, 'Genre', 'Genres');
    if (gs) p.genres = gs;
    const ts = groupOf(r, 'Tag', 'Tags');
    if (ts) p.tags = ts;
    if (v('Author') && v('Author') !== (authorOf(b, old) || '')) p.author = clear('Author') ? undefined : v('Author');
    const ws = groupOf(r, 'Warning', 'Warnings');
    if (ws) p.warnings = ws.length ? ws : undefined;
    if (v('Series')) p.seriesName = clear('Series') ? undefined : v('Series');
    if (v('Series no.')) p.seriesNo = clear('Series no.') ? undefined : Number(v('Series no.')) || undefined;
    if (v('Got it from')) p.source = clear('Got it from') ? undefined : v('Got it from');
    if (v('Language')) p.language = clear('Language') ? undefined : v('Language');
    if (v('Status')) p.status = clear('Status') ? undefined : v('Status');
    if (v('Description')) p.description = clear('Description') ? undefined : v('Description');
    if (v('Completely translated')) p.translated = clear('Completely translated') ? undefined : /^(y|yes|true|1|✓)$/i.test(v('Completely translated')) ? 'Yes' : 'No';
    if (v('Favourite')) p.fav = /^(y|yes|true|1|✓|♥|x)$/i.test(v('Favourite')) ? true : undefined;
    if (v('Reading')) {
      const want = clear('Reading') ? null : allStates().find(x => x.label.toLowerCase() === v('Reading').toLowerCase() || x.id === v('Reading').toLowerCase())?.id;
      if (want === null) p.reading = undefined;
      else if (want && want !== old.reading?.state) p.reading = setReading(old.reading, want);
    }
    return p;
  };
  async function importSheet(quiet = false): Promise<number> {
    // the .xlsx (or a .csv, if it was saved that way and is newer)
    let books: {[h: string]: string}[] = [];
    let colls: {[h: string]: string}[] | null = null;
    const [xt, ct] = [await sheetMtime(), await csvMtime()];
    if (ct > xt + 2000) {
      books = parseCsv((await readText(csvPath)) || '') as any;
    } else if (xt) {
      const z = await readZip(sheetPath);
      const wb = z ? readWorkbook(z) : {};
      books = wb.Books || Object.values(wb)[0] || [];
      colls = wb.Collections || null;
    }
    if (!books.length && !colls) {
      if (!quiet) setMessage(`There's no sheet yet. Tap "Make the sheet" first; it is saved as Document › PurrinkShelf › ${XLSX_NAME}.`);
      return 0;
    }
    let changed = 0;
    // collections first (renamed or new ones can then be used in the book rows)
    let nextColls = collections;
    if (colls) {
      const fieldOf = (t: string) => RULE_FIELDS.find(x => x.label.toLowerCase() === t.toLowerCase() || x.id === t.toLowerCase())?.id;
      const list = [...collections];
      for (const r of colls) {
        const name = (r.Name || '').trim();
        if (!name) continue;
        const i = list.findIndex(c => c.id === r.ID);
        if (name === '-') { if (i >= 0) { list.splice(i, 1); changed++; } continue; }
        const rules: Rule[] = [];
        for (let k = 1; k <= N_RULE; k++) {
          const f = fieldOf(r[`Rule ${k} check`] || '');
          const val = (r[`Rule ${k} value`] || '').trim();
          if (f && val) rules.push({field: f, op: /not|n't/i.test(r[`Rule ${k} is`] || '') ? 'not' : 'has', value: val});
        }
        const match: 'all' | 'any' = /any/i.test(r.Match || '') ? 'any' : 'all';
        const base = i >= 0 ? list[i] : {id: Date.now().toString(36) + list.length, name, rules: [], match: 'all' as const, add: [], remove: []};
        const nc = {...base, name, match, rules};
        if (JSON.stringify(nc) !== JSON.stringify(base)) { changed++; if (i >= 0) list[i] = nc; else list.push(nc); }
      }
      nextColls = list;
    }
    // books
    const memb: {id: string; names: string[]}[] = [];
    for (const l of libs) {
      const mine = books.filter(r => r.ID && r.ID.slice(0, r.ID.indexOf('|')) === l.path);
      if (!mine.length) continue;
      const cur = l.path === lib?.path ? {books: shelf.filter(x => !x.missing), meta: metaRef.current} : libData[l.path];
      if (!cur) continue;
      const m: MetaStore = {...cur.meta, books: {...cur.meta.books}};
      let here = 0;
      for (const r of mine) {
        const key = r.ID!.slice(r.ID!.indexOf('|') + 1);
        const b = cur.books.find(x => x.key === key);
        if (!b) continue;
        const names = groupOf(r, 'Add to collection', 'Collections');
        if (names) memb.push({id: r.ID!, names});
        const old = m.books[key] || {};
        const next = {...old, ...rowPatch(r, b, old)};
        if (JSON.stringify(next) !== JSON.stringify(old)) {
          m.books[key] = next;
          here++;
        }
      }
      changed += here;
      if (!here) continue;
      await saveMeta(l.path, m, cur.books);
      setLibData(d => ({...d, [l.path]: {books: cur.books, meta: m}}));
      if (l.path === lib?.path) { metaRef.current = m; setMeta(m); }
    }
    // books added to collections by hand
    if (memb.length) {
      const before = JSON.stringify(nextColls);
      nextColls = nextColls.map(c => {
        let add = [...c.add];
        let remove = [...c.remove];
        for (const x of memb) {
          const want = x.names.some(n => n.toLowerCase() === c.name.toLowerCase());
          if (want && !add.includes(x.id)) { add.push(x.id); remove = remove.filter(y => y !== x.id); }
          if (!want && add.includes(x.id)) add = add.filter(y => y !== x.id);
        }
        return {...c, add, remove};
      });
      if (JSON.stringify(nextColls) !== before) changed++;
    }
    if (nextColls !== collections) changeCollections(() => nextColls);
    log('sheet read', books.length, 'rows', changed, 'changed');
    if (!quiet || changed) say(changed ? `Updated ${changed} from the sheet` : 'The sheet has no changes');
    return changed;
  }
  /** after changes: read the sheet first if it was edited on a computer, then write it fresh */
  async function syncSheet() {
    const t = Math.max(await sheetMtime(), (await csvMtime()) - 0);
    if (t && t > (app.sheetAt || 0) + 2000) {
      await importSheet(true);
      changeApp(a => ({...a, sheetAt: Date.now()})); // written again on the next round, with the new details in it
      return;
    }
    await exportSheet();
  }

  // ---------- duplicates: the same book twice in one folder ("Book.epub", "Book (1).epub", "Book - Copy.pdf") ----------
  const dupGroups = useMemo(() => {
    const g: {[k: string]: Found[]} = {};
    for (const f of index) {
      const name = norm(shownTitle(f.book, f.meta).replace(/\s*(\(\d+\)|\[\d+\]|[-_ ]copy( \d+)?|copy of )\s*$/i, ''));
      if (!name) continue;
      (g[`${f.lib.path}|${f.book.dir}|${name}`] = g[`${f.lib.path}|${f.book.dir}|${name}`] || []).push(f);
    }
    const out: {[id: string]: {group: string; others: Found[]}} = {};
    Object.entries(g).forEach(([k, list]) => list.length > 1 && list.forEach(f => (out[`${f.lib.path}|${f.book.key}`] = {group: k, others: list.filter(x => x !== f)})));
    return out;
  }, [index]);
  const dupOf = (libPath: string, key: string) => dupGroups[`${libPath}|${key}`]?.others || [];
  const indexReady = libs.every(l => libData[l.path] || (l.path === lib?.path && books.length));
  useEffect(() => {
    // PurrinkShelf was opened from inside a book: count it as reading that book
    if (indexReady && index.length && !detectedOnce.current) {
      detectedOnce.current = true;
      detectRef.current();
    }
  }, [indexReady, index.length]); // eslint-disable-line react-hooks/exhaustive-deps
  indexReadyRef.current = indexReady && index.length > 0;
  const xCache = useRef<{[lib: string]: {[k: string]: string | null}}>({});
  const [, setXTick] = useState(0);
  const xCover = (f: Found) => f.meta.cover || (f.lib.path === lib?.path ? covers[f.book.key] : undefined) || xCache.current[f.lib.path]?.[f.book.key] || null;
  const xPending = useRef('');
  const wantCovers = (list: Found[]) => {
    const sig = list.map(f => f.lib.path + f.book.key).join('|');
    if (!sig || sig === xPending.current) return;
    xPending.current = sig;
    setTimeout(async () => {
      let changed = false;
      for (const f of list) {
        const c = (xCache.current[f.lib.path] = xCache.current[f.lib.path] || {});
        if (f.book.key in c || f.meta.cover) continue;
        await coverFor(f.lib.path, f.book, f.meta, c);
        changed = true;
      }
      if (changed) setXTick(t => t + 1);
    }, 0);
  };
  const snapOf = (f: Found, extra?: Partial<Snap>): Snap => ({
    lib: f.lib.path, libName: f.lib.name, key: f.book.key, title: shownTitle(f.book, f.meta), cover: xCover(f), folder: f.book.folder, genres: f.meta.genres, at: f.book.added, ...extra,
  });
  // New tab: books found since the last refresh, plus books still missing details
  const fresh = useMemo(
    () => index.filter(f => f.isNew || needsDetails(f.meta)).sort((a, b) => Number(!!b.isNew) - Number(!!a.isNew) || b.book.added - a.book.added),
    [index],
  );
  function goEdit(f: Found) {
    if (lib?.path === f.lib.path) setScreen({kind: 'edit', key: f.book.key, from: 'new'});
    else openLibrary(f.lib, {kind: 'edit', key: f.book.key, from: 'new'});
  }
  /** the library page with one "More" filter on (finished, favourites…) */
  function goFlag(flag: string) {
    const l = lib || libs.find(y => y.path === app.lastLib) || libs[0];
    if (!l) return;
    if (lib?.path === l.path) {
      setTags({[flag]: 1});
      setCat(null);
      setPage(1);
      setScreen({kind: 'library'});
    } else openLibrary(l, undefined, {[flag]: 1});
  }
  function goGenre(g: string) {
    const count: {[p: string]: number} = {};
    index.forEach(f => {
      if (f.meta.genres?.includes(g)) count[f.lib.path] = (count[f.lib.path] || 0) + 1;
    });
    const best = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    const l = libs.find(x => x.path === best);
    if (!l) return;
    if (lib?.path === l.path) {
      setTags({[`g:${g}`]: 1});
      setCat(null);
      setFKind('g');
      setPage(1);
      setScreen({kind: 'library'});
    } else openLibrary(l, undefined, {[`g:${g}`]: 1});
  }

  // ---------- recently read, bookmarks, moving between libraries ----------
  const snap = (b: Book, extra?: Partial<Snap>): Snap => ({
    lib: lib!.path, libName: lib!.name, key: b.key, title: titleOf(b), cover: coverUri(b), folder: b.folder, genres: metaOf(b).genres, at: Date.now(), ...extra,
  });
  const same = (x: Snap, l: string, key: string) => x.lib === l && x.key === key;
  const isMarked = (b: Book) => !!lib && app.bookmarks.some(x => same(x, lib.path, b.key));
  const toggleMark = (b: Book) => {
    if (!lib) return;
    changeApp(a => ({
      ...a,
      bookmarks: isMarked(b) ? a.bookmarks.filter(x => !same(x, lib.path, b.key)) : [snap(b), ...a.bookmarks],
    }));
  };
  /** what opening a volume changes: where you are, and Reading if you hadn't started */
  const openedPatch = (m: Meta, path: string): Meta => ({
    progress: {last: path, opened: Array.from(new Set([...(m.progress?.opened || []), path])), at: Date.now()},
    ...(!m.reading || m.reading.state === 'plan' ? {reading: setReading(m.reading, 'reading')} : {}),
  });
  const today = () => dayKey(new Date());
  const markDay = () => changeApp(a => (a.days?.includes(today()) ? a : {...a, days: [...(a.days || []), today()].slice(-400)}));
  async function readBook(b: Book, path: string) {
    markSeen(b);
    await updateMeta(b.key, openedPatch(metaOf(b), path));
    markDay();
    if (lib) {
      const v = b.vols.find(x => x.path === path);
      const s1 = snap(b, {vol: v?.n});
      changeApp(a => ({...a, recent: [s1, ...a.recent.filter(x => !same(x, s1.lib, s1.key))].slice(0, 12)}));
    }
    await read(path);
  }
  /** change a book's details in any library (not only the open one) */
  async function patchBook(l: Lib, key: string, patch: Meta) {
    if (l.path === lib?.path) return updateMeta(key, patch);
    const d = libDataRef.current[l.path];
    if (!d) return;
    const m: MetaStore = {...d.meta, books: {...d.meta.books, [key]: {...d.meta.books[key], ...patch}}};
    libDataRef.current = {...libDataRef.current, [l.path]: {books: d.books, meta: m}}; // at once: opening the library next must see it
    setLibData(x => ({...x, [l.path]: {books: d.books, meta: m}}));
    await saveMeta(l.path, m, d.books);
  }
  wishRef.current = (l: Lib, bs: Book[]) => {
    const ws = app.wishlist || [];
    if (!ws.length) return;
    const m = l.path === libRef.current?.path ? metaRef.current : libDataRef.current[l.path]?.meta;
    const got: {w: Wish; b: Book}[] = [];
    ws.forEach(w => {
      const b = bs.find(x => { const t = shownTitle(x, m?.books[x.key]); return norm(t) === norm(w.title) || similar(t, w.title) >= 0.88; });
      if (b) got.push({w, b});
    });
    if (!got.length) return;
    (async () => {
      for (const {w, b} of got) {
        const bm = m?.books[b.key] || {};
        const patch: Meta = {};
        if (w.author && !authorOf(b, bm)) patch.author = w.author;
        const said = [w.note, w.where ? `Wished for from: ${w.where}` : ''].filter(Boolean).join('\n');
        if (said && (bm.notes || []).length < MAX_NOTES) patch.notes = [...(bm.notes || []), {id: 'w' + w.id, title: 'From your wishlist', text: said, color: 'lemon', at: Date.now()}];
        if (Object.keys(patch).length) await patchBook(l, b.key, patch);
      }
      const done = new Set(got.map(x => x.w.id));
      changeApp(a => ({...a, wishlist: (a.wishlist || []).filter(x => !done.has(x.id))}));
      say(got.length === 1 ? `From your wishlist: "${got[0].w.title}" has arrived` : `${got.length} books from your wishlist have arrived`);
      log('wishlist arrived', got.map(x => x.w.title).join(', '));
    })().catch(e => log('wishlist failed', String(e)));
  };
  /** many books in one library changed at once: saved in one go */
  async function patchMany(l: Lib, patches: {[key: string]: Meta}) {
    if (!Object.keys(patches).length) return;
    const here = l.path === libRef.current?.path;
    const cur = here ? metaRef.current : libDataRef.current[l.path]?.meta || (await loadMeta(l.path));
    const next: MetaStore = {...cur, books: {...cur.books}};
    Object.entries(patches).forEach(([k, p]) => (next.books[k] = {...next.books[k], ...p}));
    const bs = libDataRef.current[l.path]?.books || (here ? books : []);
    setLibData(d => ({...d, [l.path]: {books: bs, meta: next}}));
    if (here) { metaRef.current = next; setMeta(next); }
    await saveMeta(l.path, next, bs.length ? bs : undefined);
  }
  /** Goodreads / StoryGraph export file -> reading status, dates, ratings, reviews; unread wants go to the wishlist */
  async function importSites() {
    let picked = '';
    try {
      const r: any = await FileSelector.selectFile({selectType: 1, suffixList: ['csv'], maxNum: 1, title: 'Pick your Goodreads or StoryGraph export (.csv)', needSelectFolder: DEFAULT_BACKUP_DIR.replace(/\/PurrinkShelf$/, ''), rightButtonText: 'OK'});
      const list: any[] = Array.isArray(r) ? r : r?.result || [];
      picked = list.length ? String(list[0]).replace(/^file:\/\//, '') : '';
    } catch (e) {
      log('site picker failed', String(e));
    }
    if (!picked) return;
    const rows = readSiteExport((await readText(picked)) || '');
    if (!rows) return setMessage("That file isn't a Goodreads or StoryGraph export. Goodreads: My Books › Import and export › Export library. StoryGraph: Manage account › Export StoryGraph library.");
    const per: {[lib: string]: {l: Lib; p: {[k: string]: Meta}}} = {};
    const wishes: Wish[] = [];
    let matched = 0, onList = 0;
    for (const r of rows) {
      const t = bareTitle(r.title);
      let best: Found | undefined, score = 0;
      for (const f of index) {
        const sc = similar(shownTitle(f.book, f.meta), t);
        if (sc > score) { score = sc; best = f; }
      }
      if (!best || score < 0.88) {
        if (r.state === 'plan' && (app.wishlist || []).some(w => norm(w.title) === norm(t))) onList++;
        else if (r.state === 'plan') wishes.push({id: 'imp' + wishes.length + Date.now().toString(36), title: t, author: r.author, where: `From ${r.site}`, added: Date.now()});
        continue;
      }
      matched++;
      const m = best.meta;
      const p: Meta = {};
      if (r.author && !authorOf(best.book, m)) p.author = r.author;
      if (r.state && m.reading?.state !== r.state) {
        const at = r.state === 'completed' && r.read ? r.read : Date.now();
        p.reading = {state: r.state, at, history: [...(m.reading?.history || []), {state: r.state, at}].sort((a, b) => a.at - b.at).slice(-40)};
      }
      const noteTitle = `From ${r.site}`;
      if ((r.rating || r.review) && !(m.notes || []).some(n => n.title === noteTitle) && (m.notes || []).length < MAX_NOTES)
        p.notes = [...(m.notes || []), {id: 'gr' + Date.now().toString(36) + matched, title: noteTitle, text: (r.review || '').slice(0, 500), color: 'sky' as NoteColor, at: r.read || Date.now(), rating: r.rating}];
      if (r.warnings.length && !m.warnings?.length) p.warnings = r.warnings.slice(0, 20);
      if (!Object.keys(p).length) continue;
      (per[best.lib.path] = per[best.lib.path] || {l: best.lib, p: {}}).p[best.book.key] = p;
    }
    for (const {l, p} of Object.values(per)) await patchMany(l, p);
    if (wishes.length) changeApp(a => ({...a, wishlist: [...(a.wishlist || []), ...wishes]}));
    const changed = Object.values(per).reduce((n, x) => n + Object.keys(x.p).length, 0);
    log('site import', rows[0].site, rows.length, 'rows', matched, 'matched', changed, 'changed', wishes.length, 'wishes');
    setMessage(`${rows[0].site}: ${rows.length} books in the file. ${matched} found in your libraries${changed ? `, ${changed} updated (status, dates, ratings and reviews as notes)` : ''}.${wishes.length ? ` ${wishes.length} you want to read went on your wishlist.` : ''}${onList ? ` ${onList} already on it.` : ''}${rows.length - matched - wishes.length - onList > 0 ? ` ${rows.length - matched - wishes.length - onList} aren't in your libraries.` : ''}`);
  }
  /** everything you've read or want to read, in Goodreads' layout (StoryGraph reads it too) */
  async function exportSites() {
    const shelfOf = (s?: string) => (s === 'completed' ? 'read' : s === 'reading' || s === 'rereading' ? 'currently-reading' : 'to-read');
    const rows = index
      .filter(f => f.meta.reading || ratingOf(f.meta))
      .map(f => {
        const done = [...(f.meta.reading?.history || [])].reverse().find(h => h.state === 'completed');
        const review = (f.meta.notes || []).filter(n => n.text).map(n => (n.title ? n.title + ': ' : '') + n.text).join('\n\n');
        return {title: shownTitle(f.book, f.meta), author: authorOf(f.book, f.meta), rating: ratingOf(f.meta) || undefined, read: done?.at, added: f.book.added, shelf: shelfOf(f.meta.reading?.state), review: review || undefined, shelves: [...(f.meta.fav ? ['favorites'] : []), ...(f.book.ext === 'paper' ? ['paper'] : [])]};
      });
    const wl = (app.wishlist || []).map(w => ({title: w.title, author: w.author, added: w.added, shelf: 'to-read', shelves: [], rating: undefined, read: undefined, review: w.note}));
    const path = `${DEFAULT_BACKUP_DIR}/${SITE_EXPORT}`;
    const ok = await writeText(path, goodreadsCsv([...rows, ...wl]));
    say(ok ? `Saved ${rows.length + wl.length} books: Document › PurrinkShelf › ${SITE_EXPORT}` : "Couldn't save the file");
  }
  /** list a paper book: a small .paper file in the library's "Paper books" folder holds its place */
  async function addPaperBook(l: Lib, title: string, author: string) {
    const safe = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!safe) return;
    const rel = `${PAPER_DIR}/${safe}.paper`;
    const ok = await writeText(`${l.path}/${rel}`, JSON.stringify({app: 'PurrinkShelf', paper: true, title, author: author || undefined, added: Date.now()}));
    if (!ok) {
      setMessage(`Couldn't save it in "${l.name}" (the card may be read-only). Try another library.`);
      return;
    }
    setPaperOpen(false);
    const r = await scanLib(l);
    const b = r?.books.find(x => x.key === rel);
    if (!b) return say(`Added "${title}"`);
    await patchBook(l, b.key, {paper: true, ...(author ? {author} : {}), title: title !== safe ? title : undefined});
    say(`Added the paper book "${title}"`);
    if (l.path === lib?.path) setScreen({kind: 'edit', key: b.key, viaBook: true});
    else openLibrary(l, {kind: 'edit', key: b.key, viaBook: true});
  }
  /**
   * Open a chapter. Over that very volume: find the page with the chapter's title and turn to it.
   * Elsewhere: the page found before (Settings keeps it per page count), else worked out from where the chapter sits in the text.
   */
  /**
   * Turn to a chapter only on a page that really shows it: PurrinkShelf reads the pages of the volume it is open over
   * and looks for the chapter's number or title at the top. No match, no jump.
   */
  async function confirmJump(b: Book, file: string, i: number): Promise<'jumped' | 'notfound' | 'notext' | 'nopages'> {
    const c = TOCS[file]?.[i] || (await loadContents(file))[i];
    const pg = await currentPage();
    if (!c || !pg) return 'nopages';
    const m = metaOf(b);
    const cur = m.pageMap?.[file];
    let p = cur && cur.pages === pg.pages ? cur.at[i] ?? -1 : -1;
    const guess = pageGuess(file, c, pg.pages);
    let texts = 0;
    const samples: string[] = [];
    // some readers give the text of the page on screen whatever page is asked for: then PurrinkShelf turns the page and looks
    const a = await pageText(guess);
    const z = await pageText(Math.min(pg.pages - 1, guess + 1));
    const onScreenOnly = !!a.trim() && a === z && guess + 1 < pg.pages;
    if (onScreenOnly) log('jump to page', 'the reader gives only the page on screen: turning pages to look');
    const read = async (q: number) => {
      if (onScreenOnly) {
        await turnTo(q);
        await new Promise(res => setTimeout(res, 350));
      }
      const t = await pageText(q);
      if (t.trim()) texts++;
      if (samples.length < 2 && t.trim()) samples.push(`page ${q + 1}: "${t.trim().replace(/\s+/g, ' ').slice(0, 70)}"`);
      return t;
    };
    if (p < 0) p = await findChapterPage(c, pg.pages, guess, read, onScreenOnly ? 16 : 40);
    lastLook.current = {samples, onScreenOnly};
    if (p < 0) {
      log('jump to page', texts ? `no page shows ${c.t}; ${samples.join(' · ')}` : 'the reader gave no page text');
      if (onScreenOnly) await turnTo(pg.page); // back to where you were
      return texts ? 'notfound' : 'notext';
    }
    const at = cur && cur.pages === pg.pages ? [...cur.at] : (TOCS[file] || []).map(() => -1);
    at[i] = p;
    await updateMeta(b.key, {pageMap: {...(metaOf(b).pageMap || {}), [file]: {pages: pg.pages, at}}});
    log('jump to page', `${p} for ${c.t} (checked: the page shows it)`);
    if (await jumpTo(p)) return 'jumped';
    const err = await openAt(file, p);
    if (err) setMessage(`The reader didn't open the book.\n\n${err}`);
    return 'jumped';
  }
  const noJump = (r: 'notfound' | 'notext' | 'nopages', c?: Chapter) =>
    setMessage(
      r === 'notext'
        ? "Your Supernote doesn't share the text of this book's pages with plugins, so PurrinkShelf can't check where a chapter starts. Use the reader's own table of contents for now."
        : `PurrinkShelf looked through the pages around ${c ? chShort(c) : 'the chapter'} and none shows it at the top, so it didn't move the page.${lastLook.current?.samples.length ? `\n\nWhat the reader gave:\n${lastLook.current.samples.join('\n')}` : ''}`,
    );
  async function readAt(b: Book, file: string, f: number, i: number) {
    const m = metaOf(b);
    const c = TOCS[file]?.[i];
    const opened = async () => { markSeen(b); await updateMeta(b.key, openedPatch(metaOf(b), file)); markDay(); };
    if (!c) { await opened(); return read(file); }
    // the volume PurrinkShelf is open over: find the page that shows the chapter, then turn to it
    if ((await currentFile()) === file) {
      await opened();
      const r = await confirmJump(b, file, i);
      if (r !== 'jumped') noJump(r, c);
      return;
    }
    // another volume: a page checked before (the chapter was seen on it at this page count) opens straight there
    const known = m.pos?.[file]?.pages;
    const map = m.pageMap?.[file];
    const checked = map && map.pages === known ? map.at[i] ?? -1 : -1;
    if (checked >= 0) {
      await opened();
      log('open at page', `${checked} (checked before) ${file.split('/').pop()}`);
      const err = await openAt(file, checked);
      if (err) setMessage(`The reader didn't open the book.\n\n${err}`);
      return;
    }
    // not checked yet: open the volume with PluginFileAPI.openFile at the best guess, keep PurrinkShelf up
    // while the reader loads it, then read the pages, find the one that shows the chapter and turn to it
    await opened();
    const guess = known ? pageGuess(file, c, known) : 0;
    log('open, then find', `${c.t} in ${file.split('/').pop()} (starting at page ${guess})`);
    const err = await openStay(file, guess);
    if (err) {
      pendingJump.current = {key: b.key, file, i}; // the reader opened it some other way: finish when PurrinkShelf is opened inside it
      const e2 = await openBook(file, 'reader');
      if (e2) setMessage(`The reader didn't open the book.\n\n${e2}`);
      return;
    }
    let here = false;
    for (let k = 0; k < 12 && !here; k++) {
      await new Promise(res => setTimeout(res, 400));
      here = (await currentFile()) === file;
    }
    if (here) {
      const r = await confirmJump(b, file, i);
      if (r === 'jumped') return;
      log('open, then find', `not confirmed (${r}): left at page ${guess}`);
    } else {
      pendingJump.current = {key: b.key, file, i}; // tap PurrinkShelf in the reader's toolbar and it turns to the chapter
    }
    closeView();
  }
  /** while PurrinkShelf is open over a volume: find the page every chapter starts on, by its title (once per page count) */
  async function mapChapters(l: Lib, key: string, file: string, pages: number) {
    const toc = await loadContents(file);
    if (!toc.length) return;
    const m0 = metaFor(l)?.books[key] || {};
    const at = m0.pageMap?.[file]?.pages === pages ? [...m0.pageMap[file].at] : toc.map(() => -1);
    if (at.length !== toc.length || at.every(x => x >= 0)) return;
    const cache = new Map<number, string>();
    let empty = 0, slow = 0;
    await new Promise(res => setTimeout(res, 2500)); // let PurrinkShelf finish opening first
    const readPage = async (p: number) => {
      if (!cache.has(p)) {
        const t0 = Date.now();
        const t = await pageText(p);
        slow = Date.now() - t0 > 900 ? slow + 1 : 0;
        empty = t.trim() ? 0 : empty + 1;
        cache.set(p, t);
        await new Promise(res => setTimeout(res, 120)); // small breaks, so taps stay quick
      }
      return cache.get(p) || '';
    };
    const save = async () => {
      const cur = metaFor(l)?.books[key] || {};
      await patchBook(l, key, {pageMap: {...(cur.pageMap || {}), [file]: {pages, at: [...at]}}});
    };
    // a reader that gives only the page on screen can't be looked through in the background
    const t1 = await readPage(Math.floor(pages / 3));
    const t2 = await readPage(Math.floor(pages / 3) + 1);
    if (t1.trim() && t1 === t2) { log('chapter pages', 'the reader gives only the page on screen; chapters are found when you tap them'); return; }
    let drift = 0, found = 0;
    for (let k = 0; k < toc.length; k++) {
      const est = pageGuess(file, toc[k], pages);
      if (at[k] >= 0) { drift = at[k] - est; continue; }
      const p = await findChapterPage(toc[k], pages, Math.max(0, Math.min(pages - 1, est + drift)), readPage);
      if (p >= 0) { at[k] = p; drift = p - est; found++; }
      if (empty >= 8) { log('chapter pages', 'the reader gave no page text; stopped'); break; } // closed, or not supported
      if (slow >= 3) { log('chapter pages', 'the reader is slow to give page text; stopped to keep things quick'); break; }
      if (found && found % 10 === 0) await save();
    }
    await save();
    log('chapter pages', `${at.filter(x => x >= 0).length} of ${toc.length} found by title in ${file.split('/').pop()}`);
  }
  async function removePaperBook(b: Book) {
    if (!lib || b.ext !== 'paper') return;
    const ok = await removePaper(b.files[0]);
    if (!ok) return setMessage("Couldn't remove it. Allow PurrinkShelf to delete files (Settings › Permissions), or delete the .paper file in the library's Paper books folder.");
    await patchBook(lib, b.key, {notes: undefined, reading: undefined, paper: undefined});
    say(`Removed the paper book "${titleOf(b)}"`);
    await scanLib(lib);
    setScreen({kind: 'library'});
  }
  /** PurrinkShelf is opened from Supernote's toolbar inside a document: if that document is one of your books, note it */
  const detectRef = useRef<() => void>(() => {});
  const [nextUp, setNextUp] = useState<{lib: string; key: string; from: string; to: string} | null>(null);
  detectRef.current = async () => {
    const path = await currentFile();
    if (!path) return;
    const f = index.find(x => x.book.files.includes(path));
    if (!f) return;
    const again = f.meta.progress?.last === path && Date.now() - (f.meta.progress?.at || 0) < 30 * 60000;
    // the page you are on (and the file's page count, so chapters can be opened at their page)
    const pg = await currentPage();
    const finished = !!pg && pg.page >= pg.pages - 2;
    await patchBook(f.lib, f.book.key, {
      ...openedPatch(f.meta, path),
      ...(pg ? {pos: {...(f.meta.pos || {}), [path]: {...pg, at: Date.now()}}} : {}),
      ...(finished && !f.meta.done?.[path] ? {done: {...(f.meta.done || {}), [path]: Date.now()}} : {}),
    });
    const waiting = pendingJump.current;
    if (waiting && waiting.file === path && waiting.key === f.book.key) {
      pendingJump.current = null;
      const r = await confirmJump(f.book, path, waiting.i);
      if (r === 'jumped') return;
      noJump(r, TOCS[path]?.[waiting.i]);
    }
    if (pg && settings.findPages && /\.epub$/i.test(path)) mapChapters(f.lib, f.book.key, path, pg.pages).catch(e => log('chapter pages failed', String(e)));
    const k = f.book.files.indexOf(path);
    const next = f.book.files[k + 1];
    if (finished && next && !f.meta.done?.[next]) {
      setNextUp({lib: f.lib.path, key: f.book.key, from: path, to: next});
      if (f.lib.path === libRef.current?.path) setScreen({kind: 'book', key: f.book.key, from: 'home'});
      else openLibrary(f.lib, {kind: 'book', key: f.book.key, from: 'home'});
    }
    markDay();
    const v = f.book.vols.find(x => x.path === path);
    const s1 = snapOf(f, {vol: v?.n, at: Date.now()});
    changeApp(a => ({...a, recent: [s1, ...a.recent.filter(x => !same(x, s1.lib, s1.key))].slice(0, 12)}));
    log('reading in Supernote', path);
    if (!again) say(`Reading now: ${shownTitle(f.book, f.meta)}${v ? `, ${v.kind || 'Vol'} ${v.n}` : ''}`);
  };
  useEffect(() => on('opened', () => detectRef.current()), []);
  const detectedOnce = useRef(false);

  function goBook(x: Snap, from: From) {
    const l = libs.find(y => y.path === x.lib);
    if (!l) {
      setMessage(`"${x.libName}" isn't in your libraries any more.`);
      return;
    }
    if (lib?.path === l.path) setScreen({kind: 'book', key: x.key, from});
    else openLibrary(l, {kind: 'book', key: x.key, from});
  }
  function goLibrary() {
    if (lib) return setScreen({kind: 'library'});
    const l = libs.find(y => y.path === app.lastLib) || (libs.length === 1 ? libs[0] : null);
    if (l) openLibrary(l);
    else setScreen({kind: 'libraries'});
  }
  // ---------- collections ----------
  const collections = app.collections || STARTER_COLLECTIONS;
  const [colSel, setColSel] = useState<string | null>(null); // null = the grid of collections
  const [colEdit, setColEdit] = useState(false);
  const [colDrop, setColDrop] = useState(false);
  const [helpQ, setHelpQ] = useState('');
  const changeCollections = (f: (c: Coll[]) => Coll[]) => changeApp(a => ({...a, collections: f(a.collections || STARTER_COLLECTIONS)}));
  const factsOf = (f: Found) => ({lib: f.lib, book: f.book, meta: f.meta});
  const toggleIn = (c: Coll, l: Lib, key: string, on: boolean) => {
    const id = `${l.path}|${key}`;
    changeCollections(list => list.map(x => x.id !== c.id ? x : on
      ? {...x, add: [...x.add.filter(y => y !== id), id], remove: x.remove.filter(y => y !== id)}
      : {...x, add: x.add.filter(y => y !== id), remove: [...x.remove.filter(y => y !== id), id]}));
  };

  const rememberSearch = (q: string) => {
    const t = q.trim();
    if (t) changeApp(a => ({...a, searches: [t, ...a.searches.filter(x => x.toLowerCase() !== t.toLowerCase())].slice(0, 6)}));
  };

  async function updateMeta(key: string, patch: Meta) {
    if (!lib) return;
    const cur = metaRef.current;
    const next: MetaStore = {...cur, books: {...cur.books, [key]: {...cur.books[key], ...patch}}};
    metaRef.current = next;
    setMeta(next);
    setLibData(d => ({...d, [lib.path]: {books, meta: next}}));
    const ok = await saveMeta(lib.path, next);
    if (!ok && !saveWarned.current) {
      saveWarned.current = true;
      setPermOpen(true); // nothing could be saved anywhere: show the permissions card once
    }
  }

  async function read(path: string) {
    log('open book', path);
    const err = await openBook(path); // PluginFileAPI.openFile(full path, -1), at the last page read
    log('open book result', err || 'ok');
    if (err) setMessage(`The reader didn't open the book.\n\n${err}`);
  }

  // load covers for whatever is on screen
  const needCovers = async (list: Book[]) => {
    if (!lib) return;
    let changed = false;
    for (const b of list) {
      if (b.key in coverCache.current && !metaOf(b).cover) continue;
      await coverFor(lib.path, b, metaOf(b), coverCache.current);
      changed = true;
    }
    if (changed) setCovers({...coverCache.current});
  };
  const coverUri = (b: Book) => metaOf(b).cover || covers[b.key] || null;
  // ask for covers after drawing, never during it
  const pendingCovers = useRef<string>('');
  const scheduleCovers = (list: Book[]) => {
    const sig = list.map(b => b.key).join('|');
    if (!sig || sig === pendingCovers.current) return;
    pendingCovers.current = sig;
    setTimeout(() => needCovers(list), 0);
  };

  // ---------- filtering and sorting (Mihon-style) ----------
  const namesOf = (field: 'genres' | 'tags') =>
    Array.from(new Set(books.flatMap(b => meta.books[b.key]?.[field] || []))).sort((a, b) => a.localeCompare(b));
  const allGenres = useMemo(() => namesOf('genres'), [books, meta]); // eslint-disable-line react-hooks/exhaustive-deps
  const allTags = useMemo(() => namesOf('tags'), [books, meta]); // eslint-disable-line react-hooks/exhaustive-deps
  const allCats = useMemo(
    () => Array.from(new Set([...shelf.flatMap(b => catsOf(b, meta.books[b.key])), ...index.flatMap(f => catsOf(f.book, f.meta))])).sort((a, b) => a.localeCompare(b)),
    [shelf, meta, index],
  );
  const readKeys = useMemo(() => {
    const m: {[k: string]: number} = {};
    app.recent.forEach((x, i) => { if (x.lib === lib?.path) m[x.key] = i + 1; });
    return m;
  }, [app.recent, lib]);
  const flagsOf = (b: Book): string[] => {
    const m = meta.books[b.key] || {};
    const f: string[] = [];
    f.push(readKeys[b.key] ? 'f:started' : 'f:unread');
    if (lib && app.bookmarks.some(x => x.lib === lib.path && x.key === b.key)) f.push('f:bookmarked');
    if (m.notes?.length) f.push('f:notes');
    if (m.fav) f.push('f:fav');
    if (m.reading?.state === 'reading' || m.reading?.state === 'rereading') f.push('f:inprogress');
    if (timesRead(m.reading) > 0) f.push('f:finished');
    if (ratingOf(m)) f.push('f:rated');
    if (lib && dupOf(lib.path, b.key).length) f.push('f:dup');
    if (meta.newKeys?.includes(b.key)) f.push('f:new');
    if (/(^|[^n])complete/i.test(m.status || '')) f.push('f:completed');
    if (m.translated === 'Yes') f.push('f:translated');
    if (needsDetails(m)) f.push('f:needs');
    if (b.vols.length > 1) f.push('f:series');
    if (b.missing) f.push('f:missing');
    f.push(b.ext === 'paper' ? 'f:paper' : 'f:ebook');
    if (m.loan) f.push('f:loan');
    return f;
  };
  const keysOf = (b: Book) => {
    const m = meta.books[b.key] || {};
    const au = authorOf(b, m);
    const o = m.ao3;
    const ao3 = o ? [
      ...(settings.ao3Keep.rating && o.rating ? ['R:' + o.rating] : []),
      ...(settings.ao3Keep.fandom ? [...o.fandoms.map(x => 'F:' + x), ...o.ships.map(x => 'S:' + x), ...o.characters.map(x => 'H:' + x)] : []),
      ...(settings.ao3Keep.tags ? o.tags.filter(t => !(m.tags || []).includes(t)).map(t => 't:' + t) : []),
      ...(settings.ao3Keep.rating && settings.warnings ? o.warnings.filter(w => !(m.warnings || []).includes(w)).map(w => 'w:' + w) : []),
      'f:ao3',
    ] : [];
    return [
      ...(m.genres || []).map(g => 'g:' + g), ...(m.tags || []).map(t => 't:' + t), ...catsOf(b, m).map(c => 'c:' + c), ...(au ? ['a:' + au] : []),
      ...(settings.warnings ? (m.warnings || []).map(w => 'w:' + w) : []), ...(m.language ? ['l:' + m.language] : []), 's:' + readLabel(m.reading?.state),
      ...ao3, ...flagsOf(b),
    ];
  };
  const matches = (b: Book, ts: TagState, skip?: string) => {
    const bt = keysOf(b);
    const on = Object.keys(ts).filter(t => t !== skip);
    if (on.some(t => ts[t] === -1 && bt.includes(t))) return false;
    // flags must all hold; genres, tags and categories follow "match all / any"
    if (on.some(t => t.startsWith('f:') && ts[t] === 1 && !bt.includes(t))) return false;
    const inc = on.filter(t => ts[t] === 1 && !t.startsWith('f:'));
    if (!inc.length) return true;
    return mode === 'all' ? inc.every(t => bt.includes(t)) : inc.some(t => bt.includes(t));
  };
  const inCat = (b: Book) => !cat || catsOf(b, meta.books[b.key]).includes(cat);
  const sortKey = (b: Book, by: SortBy): string | number => {
    const m = meta.books[b.key] || {};
    if (by === 'read') return readKeys[b.key] ? 1000 - readKeys[b.key] : -1; // higher = read more recently
    if (by === 'added') return b.added;
    if (by === 'vols') return Math.max(1, b.vols.length);
    if (by === 'category') return catsOf(b, m).join(' / ').toLowerCase() || '~';
    if (by === 'author') return (authorOf(b, m) || '~').toLowerCase();
    if (by === 'rating') return ratingOf(m) || 0;
    return (m.title || b.fileTitle).replace(/^(the|a|an)\s+/i, '').toLowerCase();
  };
  const results = useMemo(() => {
    const {by, asc} = settings.sort;
    const sep = settings.ao3 === 'separate' && shelf.some(b => meta.books[b.key]?.ao3);
    const list = shelf.filter(b => inCat(b) && matches(b, tags) && (!sep || !!meta.books[b.key]?.ao3 === ao3Only));
    const k = new Map(list.map(b => [b.key, sortKey(b, by)]));
    list.sort((a, b) => {
      const x = k.get(a.key)!, y = k.get(b.key)!;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, {numeric: true});
      return asc ? c : -c;
    });
    return list;
  }, [shelf, tags, mode, cat, settings.sort, settings.ao3, ao3Only, meta, readKeys, app.bookmarks]); // eslint-disable-line react-hooks/exhaustive-deps
  // categories as a tree (Category › Sub-category) for the picker at the top
  const catTree = useMemo(() => {
    const parentOf: {[c: string]: string} = {};
    const kids: {[p: string]: Set<string>} = {};
    const count: {[c: string]: number} = {};
    shelf.forEach(b => {
      const cs = catsOf(b, meta.books[b.key]);
      cs.forEach((c, i) => {
        count[c] = (count[c] || 0) + 1;
        if (!(c in parentOf)) parentOf[c] = i ? cs[i - 1] : '';
        (kids[parentOf[c]] = kids[parentOf[c]] || new Set()).add(c);
      });
    });
    const out: {name: string; depth: number; count: number}[] = [];
    const seen = new Set<string>();
    const walk = (p: string, d: number) =>
      Array.from(kids[p] || []).sort((a, b) => a.localeCompare(b)).forEach(c => {
        if (seen.has(c)) return;
        seen.add(c);
        out.push({name: c, depth: d, count: count[c]});
        walk(c, d + 1);
      });
    walk('', 0);
    return out;
  }, [shelf, meta]);

  /** move a book's details to the file the reader picks (when they were joined to the wrong one) */
  async function relinkBook(b: Book) {
    if (!lib) return;
    let picked = '';
    try {
      const r: any = await FileSelector.selectFile({selectType: 1, suffixList: ['epub', 'pdf', 'cbz', 'fb2', 'xps', 'mobi', 'txt'], maxNum: 1, title: 'Choose the right file', needSelectFolder: lib.path, rightButtonText: 'OK'});
      const list: any[] = Array.isArray(r) ? r : r?.result || [];
      picked = list.length ? String(list[0]).replace(/^file:\/\//, '') : '';
    } catch (e) {
      log('relink picker failed', String(e));
    }
    if (!picked) return;
    const target = books.find(x => x.files.includes(picked));
    if (!target) {
      const other = libs.find(l => l.path !== lib.path && picked.startsWith(l.path + '/'));
      setMessage(other ? `That file is in your "${other.name}" library. Open that library and pick it from there.` : "That file isn't in this library. Add its folder in Data and storage first, then try again.");
      return;
    }
    if (target.key === b.key) return say('That is already the file for this book.');
    const cur = metaRef.current;
    const old = cur.books[b.key] || {};
    const {seen, ...details} = old;
    const next: MetaStore = {...cur, books: {...cur.books, [target.key]: {...(cur.books[target.key] || {}), ...details}}, missing: {...(cur.missing || {})}};
    delete next.books[b.key];
    delete next.missing![b.key];
    metaRef.current = next;
    setMeta(next);
    setLibData(d => ({...d, [lib.path]: {books, meta: next}}));
    await saveMeta(lib.path, next);
    const fix = (l: Snap[]) => l.map(x => (x.lib === lib.path && x.key === b.key ? {...x, key: target.key} : x));
    changeApp(a => ({...a, recent: fix(a.recent), bookmarks: fix(a.bookmarks)}));
    const oldId = `${lib.path}|${b.key}`, newId = `${lib.path}|${target.key}`;
    changeCollections(list => list.map(c => ({...c, add: c.add.map(x => (x === oldId ? newId : x)), remove: c.remove.map(x => (x === oldId ? newId : x))})));
    log('relinked by hand', b.key, '->', target.key);
    say(`Details moved to "${(picked.split('/').pop() || '').replace(/\.[^.]+$/, '')}"`);
    setScreen({kind: 'book', key: target.key, from: screen.kind === 'edit' || screen.kind === 'book' ? screen.from : undefined});
  }

  async function pickCover(): Promise<string | null> {
    try {
      const dir = await screenshotDir();
      log('cover picker in', dir);
      const r: any = await FileSelector.selectFile({
        selectType: 1,
        suffixList: ['png', 'jpg', 'jpeg', 'bmp', 'webp'],
        maxNum: 1,
        title: 'Choose a cover',
        needSelectFolder: dir,
        rightButtonText: 'OK',
      });
      const list: any[] = Array.isArray(r) ? r : r?.result || [];
      log('cover picker returned', list);
      if (!list.length) return null;
      const src = String(list[0]).replace(/^file:\/\//, '');
      // keep a copy in the library, so the cover stays if the screenshot is deleted
      return (await copyImage(src, `${DEFAULT_BACKUP_DIR}/covers/own-${Date.now().toString(36)}.png`)) || src;
    } catch (e) {
      log('cover picker failed', String(e));
      setMessage("Supernote's file picker didn't open. Try again, or put the picture in the SCREENSHOT folder.");
      return null;
    }
  }

  // ===================== screens =====================
  const shell = (body: React.ReactNode) => (
    <View style={st.screen}>
      {body}
      {card}
      {calOpen ? (
        <CalibreCard
          items={calItems}
          at={app.calibreAt}
          view={calOpen}
          setView={setCalOpen}
          onClose={() => setCalOpen(null)}
          onDecide={(f, field, use) => calDecide(f.lib, f.book.key, field, use)}
          onAll={async use => {
            for (const f of calWaiting) for (const field of Object.keys(f.meta.calibre?.pending || {}) as CalField[]) await calDecide(f.lib, f.book.key, field, use);
          }}
          preview={(f, m, diff) => (
            <BookPage
              preview
              diff={diff}
              book={f.book} meta={m} title={shownTitle(f.book, m)} cats={catsOf(f.book, m)} cover={f.lib.path === lib?.path ? coverUri(f.book) : m.cover || null}
              paging="arrows" volGrid={false} setVolGrid={() => {}} onRead={() => {}} onEdit={() => {}} onBack={() => {}} onFilter={() => {}}
              marked={false} onMark={() => {}} onNotes={() => {}} onPaste={() => {}} onFav={() => {}} onReading={() => {}}
              collections={[]} onCollection={() => {}} onNewCollection={() => {}} onReload={() => {}} reloading={false}
              author={authorOf(f.book, m)} dup={null} showLength={settings.length} showWarnings={settings.warnings}
            />
          )}
        />
      ) : null}
      {showSettings && (
        <SettingsSheet
          start={setsAt}
          ao3Count={index.filter(f => f.meta.ao3).length}
          calibre={{waiting: calWaiting.length, decided: calDecided.length, last: app.calibreAt, onOpen: () => fromSettings(() => setCalOpen({kind: 'list'})), onSync: () => syncCalibre(true)}}
          settings={settings}
          change={changeSettings}
          onClose={() => { setShowSettings(false); setSetsAt(undefined); }}
          onLibraries={() => fromSettings(() => setScreen({kind: 'libraries'}))}
          missing={settings.missing}
          onHelp={() => fromSettings(() => setScreen({kind: 'help'}))}
          onActivity={() => fromSettings(() => setShowActivity(true))}
          activityCount={(app.activity || []).length}
          onPerms={() => fromSettings(async () => { setPerm(await permStatus()); setPermOpen(true); })}
          permNote={`${Object.values(perm).filter(v => v >= 1).length} of ${PERMS.length} allowed`}
          libs={libs}
          lib={lib}
          onLib={l => { setShowSettings(false); if (l.path !== lib?.path) openLibrary(l); }}
          onClearSearches={() => changeApp(a => ({...a, searches: []}))}
          onClearHistory={() => changeApp(a => ({...a, recent: []}))}
          counts={{searches: app.searches.length, recent: app.recent.length}}
        />
      )}
      {toasts.length && !message && !sheet && !showSettings ? (
        // see-through and not tappable: taps go to whatever is underneath; everything is kept in Settings › Activity
        <View style={st.toastStack} pointerEvents="none">
          {toasts.map((x, i) => (
            <View key={x.id} style={[st.toast, i < toasts.length - 1 && {opacity: 0.75}]}>
              {CAT ? <CatImg name="paw" w={px(18)} h={px(18)} /> : <Icon name="clock" size={px(18)} />}
              <Text style={st.toastText} numberOfLines={2}>{x.t}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {paperOpen ? <PaperCard libs={libs} lib={lib} onClose={() => setPaperOpen(false)} onAdd={addPaperBook} onWish={w => { changeApp(a => ({...a, wishlist: [w, ...(a.wishlist || [])]})); setPaperOpen(false); say(`"${w.title}" is on your wishlist and waits in New until its file is in a library`); }} /> : null}
      {showActivity ? <ActivityCard items={app.activity || []} onClose={() => { setShowActivity(false); closedLayer(); }} onClear={() => changeApp(a => ({...a, activity: []}))} /> : null}
      {permOpen ? (
        <View style={st.overlay}>
          <View style={st.dialog}>
            <Text style={[st.h2, {marginTop: 0}]}>Let PurrinkShelf use your files</Text>
            <Text style={[st.para, {fontSize: px(18)}]}>{'The button below opens Supernote\'s own question, once for each of these. Choose "Always allow" in it: plugins can\'t pick that for you, and "Allow this time only" means Supernote asks again next time.'}</Text>
            {PERMS.map(p => {
              const v = perm[p.id] || 0;
              const once = permChoice[p.id] === 1;
              const state = v >= 1 ? (once ? 'This time only' : 'Allowed') : 'Not yet';
              return (
                <View key={p.id} style={st.permRow}>
                  <Icon name={p.icon} size={px(30)} />
                  <View style={{flex: 1, marginLeft: px(12)}}>
                    <Text style={st.choiceTitle}>{p.label}</Text>
                    <Text style={st.small}>{p.why}</Text>
                  </View>
                  <View style={[st.permState, v >= 1 && !once && st.btnDark]}>
                    <Text style={[st.small, {fontWeight: 'bold', color: v >= 1 && !once ? '#ffffff' : BLACK}]}>{state}</Text>
                  </View>
                </View>
              );
            })}
            <View style={[st.permRow, {borderTopWidth: 1, borderColor: '#888888', paddingTop: px(12), marginTop: px(4)}]}>
              <Icon name="bookmark" size={px(30)} />
              <View style={{flex: 1, marginLeft: px(12), marginRight: px(10)}}>
                <Text style={st.choiceTitle}>Let plugin run in background</Text>
                <Text style={st.small}>{"Helps chapters open at the right page: while PurrinkShelf is open over a book, it looks through that volume's pages once to find where each chapter starts, and remembers them. It stops when you close it. Turn off to save battery: chapters then open close to their page."}</Text>
              </View>
              <Pill toggle label={settings.findPages ? 'On' : 'Off'} active={settings.findPages} width={px(84)} onPress={() => changeSettings({findPages: !settings.findPages})} />
            </View>
            {Object.keys(perm).length && PERMS.every(p => (perm[p.id] || 0) >= 1 && permChoice[p.id] !== 1) ? (
              <Btn dark icon="check" label="All allowed" onPress={() => { setPermOpen(false); closedLayer(); }} style={{marginTop: px(14)}} />
            ) : (
              <>
                <Btn dark icon="check" label="Ask Supernote" onPress={allowAll} style={{marginTop: px(14)}} />
                <Btn small label="Not now" onPress={() => { setPermOpen(false); closedLayer(); }} style={{marginTop: px(10)}} />
              </>
            )}
            {readOnlyLibs.size ? (
              <Text style={[st.small, {marginTop: px(12)}]}>{"Note: plugins can't write on this SD card, so PurrinkShelf keeps your details on the Supernote itself (and in the backup). Nothing to change."}</Text>
            ) : null}
          </View>
        </View>
      ) : null}
      {message ? (
        <View style={st.overlay}>
          <View style={st.dialog}>
            <Text style={st.para}>{message}</Text>
            <Btn dark label="OK" onPress={() => setMessage(null)} />
          </View>
        </View>
      ) : null}
      {askOpen ? (
        <View style={st.overlay}>
          <View style={st.dialog}>
            <Text style={[st.h2, {marginTop: 0}]}>{askOpen.title}</Text>
            <Text style={st.para}>{askOpen.text}</Text>
            <View style={{flexDirection: 'row', marginTop: px(6)}}>
              <Btn label="Cancel" onPress={() => setAskOpen(null)} style={{flex: 1, marginRight: px(8)}} />
              <Btn dark label={askOpen.ok} onPress={() => { const go = askOpen.go; setAskOpen(null); go(); }} style={{flex: 2}} />
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );

  const taskbar = (tab: Tab) => (
    <Taskbar
      tab={tab}
      newCount={fresh.length}
      onTab={t => {
        if (t === 'home') setScreen({kind: 'home'});
        else if (t === 'library') goLibrary();
        else if (t === 'bookmarks') setScreen({kind: 'bookmarks'});
        else if (t === 'new') setScreen({kind: 'new'});
        else setScreen({kind: 'profile'});
      }}
    />
  );
  const recentFound = (): {x: Snap; f?: Found}[] =>
    app.recent.map(x => {
      const f = index.find(y => y.lib.path === x.lib && y.book.key === x.key);
      return {x: f ? snapOf(f, {vol: x.vol, at: x.at}) : x, f};
    });
  const genreCards = (): {name: string; count: number; f?: Found}[] => {
    const m: {[g: string]: Found[]} = {};
    index.forEach(f => (f.meta.genres || []).forEach(g => (m[g] = m[g] || []).push(f)));
    const used = new Set<string>(); // give each genre a different book's cover where possible
    return Object.keys(m)
      .sort((a, b) => m[b].length - m[a].length || a.localeCompare(b))
      .map(g => {
        const id = (f: Found) => f.lib.path + f.book.key;
        const f = m[g].find(x => xCover(x) && !used.has(id(x))) || m[g].find(x => !used.has(id(x))) || m[g][0];
        used.add(id(f));
        return {name: g, count: m[g].length, f};
      });
  };

  // ----- book page and edit page: a card over the page you came from (tap outside to close) -----
  let card: React.ReactNode = null;
  let view: Screen = screen;
  if (!['libraries', 'book', 'edit', 'missing', 'exclude', 'browse', 'pickroot', 'coledit'].includes(screen.kind)) {
    if (screen.kind !== 'help') beforeHelp.current = screen;
    lastBase.current = screen;
  }
  if (screen.kind === 'book' || screen.kind === 'edit') {
    view = {kind: screen.from || 'library'} as Screen;
    const close = () => setScreen(view);
    const b = shelf.find(x => x.key === screen.key);
    if (!b || !lib) {
      card = (
        <ModalCard onOutside={close}>
          <CardHeader title="" onBack={close} onClose={close} />
          <Text style={[st.para, st.pad]}>{lib && scanning[lib.path] && !books.length ? 'Looking for books…' : 'This book is no longer in the folder.'}</Text>
        </ModalCard>
      );
    } else {
    const splitBook = (x: Book) =>
      regroup(lib, m => {
        if (x.series === 'group') {
          const g = {...(m.groups || {})};
          delete g[x.key.replace(/^group:/, '')];
          return {...m, groups: g};
        }
        return {...m, series: {...(m.series || {}), [x.dir]: false}};
      }).then(() => { say(`Split "${titleOf(x)}" back into ${x.files.length} books`); setScreen({kind: 'library'}); });
    const backFromEdit = () => setScreen(screen.kind === 'edit' && screen.viaBook ? {kind: 'book', key: b.key, from: screen.from} : view);
    if (screen.kind === 'edit') {
      card = (
        <EditPage
          book={b}
          meta={metaOf(b)}
          allGenres={allGenres}
          allTags={allTags}
          allCats={allCats}
          cover={coverUri(b)}
          onPickCover={pickCover}
          onSplit={b.series ? () => splitBook(b) : undefined}
          onRelink={() => relinkBook(b)}
          allWarnings={Array.from(new Set(index.flatMap(f => f.meta.warnings || []))).sort()}
          showWarnings={settings.warnings}
          onRemovePaper={b.ext === 'paper' ? () => removePaperBook(b) : undefined}
          onCancel={backFromEdit}
          onSave={async m => {
            await updateMeta(b.key, m);
            backFromEdit();
          }}
        />
      );
    } else {
    scheduleCovers([b]);
    const goFilter = (k: FilterKind, v: string) => {
      if (k === 'c') { setCat(v); setTags({}); }
      else { setTags({[`${k}:${v}`]: 1}); setFKind(k); }
      setPage(1);
      setScreen({kind: 'library'});
    };
    const mb = metaOf(b);
    card = (
      <ModalCard onOutside={close}>
      <BookPage
        key={b.key}
        book={b}
        meta={metaOf(b)}
        title={titleOf(b)}
        cats={catsOf(b, metaOf(b))}
        cover={coverUri(b)}
        paging={settings.paging}
        showLength={settings.length}
        showWarnings={settings.warnings}
        volGrid={volGrid}
        setVolGrid={setVolGrid}
        onRead={path => { setNextUp(null); readBook(b, path); }}
        onReadAt={(file, f, i) => readAt(b, file, f, i)}
        onMarks={marks => updateMeta(b.key, {marks})}
        first={settings.bookFirst}
        chaptersAt={settings.chaptersAt}
        nextUp={nextUp && nextUp.lib === lib.path && nextUp.key === b.key ? nextUp : null}
        onNextLater={() => setNextUp(null)}
        onCalibre={() => setCalOpen({kind: 'book', lib: lib.path, key: b.key})}
        onNewState={label => {
          const have = settings.customStates.find(x => x.label.toLowerCase() === label.toLowerCase());
          if (have) { if (have.hidden) changeSettings({customStates: settings.customStates.map(x => (x === have ? {...x, hidden: false} : x))}); return have.id as ReadState; }
          const id = `c:${Date.now().toString(36)}` as ReadState;
          changeSettings({customStates: [...settings.customStates, {id, label}]});
          setCustomStates([...settings.customStates, {id, label}]);
          return id;
        }}
        onHideState={id => changeSettings({customStates: settings.customStates.map(x => (x.id === id ? {...x, hidden: true} : x))})}
        marked={isMarked(b)}
        onNotes={notes => updateMeta(b.key, {notes})}
        onPaste={async what => {
          const m = metaOf(b);
          const text = [
            titleOf(b),
            m.genres?.length ? `Genre: ${m.genres.join(', ')}` : '',
            m.tags?.length ? `Tags: ${m.tags.join(', ')}` : '',
            [m.language && `Language: ${m.language}`, m.status && `Status: ${m.status}`].filter(Boolean).join('  ·  '),
            m.description ? `\n${m.description}` : '',
          ].filter(Boolean).join('\n');
          const copied = await copyText(text);
          if (what === 'copy') {
            setMessage(copied ? 'Copied. Paste it into a text box in any note.' : "Couldn't copy the text.");
            return;
          }
          const err = await pasteIntoNote({
            cover: what === 'details' ? null : coverUri(b),
            coverOut: await pluginFile('paste.png'),
            text: what === 'cover' ? undefined : text,
          });
          if (err) setMessage(err);
        }}
        onMark={() => toggleMark(b)}
        onEdit={() => setScreen({kind: 'edit', key: b.key, from: screen.from, viaBook: true})}
        onBack={close}
        onFilter={goFilter}
        onFav={() => updateMeta(b.key, {fav: mb.fav ? undefined : true})}
        onReading={st2 => updateMeta(b.key, {reading: setReading(mb.reading, st2)})}
        collections={collections.map(c => ({c, on: inCollection(c, {lib, book: b, meta: mb})}))}
        onCollection={(c, on) => toggleIn(c, lib, b.key, on)}
        onNewCollection={() => setScreen({kind: 'coledit', id: null})}
        reloading={!!scanning[lib.path]}
        author={authorOf(b, mb)}
        dup={(() => {
          const d = dupGroups[`${lib.path}|${b.key}`];
          if (!d) return null;
          return {
            others: d.others.map(o => ({title: shownTitle(o.book, o.meta), where: (o.book.files[0] || '').split('/').pop() || '', onOpen: () => setScreen({kind: 'book', key: o.book.key, from: screen.from})})),
            ignored: !!app.dupIgnore?.includes(d.group),
            onIgnore: () => changeApp(a => ({...a, dupIgnore: [...(a.dupIgnore || []), d.group]})),
            onFiles: async () => {
              const app2 = await openFileManager();
              if (!app2) setMessage(`PurrinkShelf couldn't open the file manager. The copies are in: ${b.dir || lib.name}`);
            },
          };
        })()}
        onReload={async () => {
          // look at the folder again: new, removed or renamed volumes
          const before = b.files.length;
          const r = await scanLib(lib);
          if (!r) return say("Couldn't read the folder. Is the card in?");
          const moved = r.relinked.find(([o]) => o === b.key);
          const now = r.books.find(x => x.key === (moved ? moved[1] : b.key));
          if (moved) setScreen({kind: 'book', key: moved[1], from: screen.from});
          if (!now) return say('This book is no longer in the folder. Its details are kept as a missing link.');
          const d = now.files.length - before;
          say(moved ? 'The file was renamed: reconnected with its details.' : d > 0 ? `${d} new file${d === 1 ? '' : 's'} found` : d < 0 ? `${-d} file${d === -1 ? '' : 's'} gone` : 'Up to date: nothing changed.');
        }}
      />
      </ModalCard>
    );
    }
    }
  }


  if (screen.kind === 'libraries') {
    // Data and storage opens as a card over the page you were on; closing it goes back there
    view = lastBase.current;
    const closeData = () => { setScreen(lastBase.current); closedLayer(); };
    const dataOf = (l: Lib) => (l.path === lib?.path ? {books, meta} : libData[l.path]);
    const allMissing = libs.flatMap(l => { const d = dataOf(l); return d ? missingBooks(d.meta).map(b => ({l, b, m: d.meta.books[b.key]})) : []; });
    card = (
      <ModalCard onOutside={closeData}>
        <CardHeader title="Data and storage" onBack={closeData} onClose={closeData} />
        <DataPage
          libs={libs}
          info={l => {
            const d = dataOf(l);
            const n = d?.meta.newKeys?.length || 0;
            const miss = d ? Object.keys(d.meta.missing || {}).length : 0;
            return {
              books: d ? d.books.length : null,
              line: d ? [`${d.books.length} book${d.books.length === 1 ? '' : 's'}`, n ? `${n} new` : '', miss ? `${miss} missing link${miss === 1 ? '' : 's'}` : '', readOnlyLibs.has(l.path) ? 'details kept on Supernote' : ''].filter(Boolean).join('  ·  ') : 'Not read yet',
              when: d?.meta.lastScan ? ago(d.meta.lastScan) : '',
              busy: !!scanning[l.path],
            };
          }}
          missing={settings.missing}
          setMissing={v => changeSettings({missing: v})}
          missingCount={allMissing.length}
          onOpen={l => openLibrary(l)}
          onRefresh={l => (l ? refreshAll(l) : refreshAll())}
          onRemove={async l => {
            const n = libs.filter(x => x.path !== l.path);
            setLibs(n);
            await saveLibraries(n);
            if (lib?.path === l.path) { setLib(null); setBooks([]); }
            say(`Removed ${l.name}. Your books and details are still in the folder.`);
          }}
          onAdd={addLibrary}
          onPicker={addFromBook}
          onMissing={() => setScreen({kind: 'missing'})}
          onExclude={l => setScreen({kind: 'exclude', lib: l.path, path: ''})}
          sheet={{
            when: app.sheetAt || null,
            onMake: async () => say((await exportSheet()) ? `Saved: Document › PurrinkShelf › ${XLSX_NAME}` : "Couldn't make the sheet"),
            onRead: () => importSheet(),
            onSiteImport: importSites,
            onSiteExport: exportSites,
            onHelp: () => setScreen({kind: 'help', topic: 'sheet'}),
          }}
          backup={{
            dir: settings.backupDir || DEFAULT_BACKUP_DIR,
            when: lastBackup,
            onNow: async () => { if (await backupNow()) say('Backed up'); else setPermOpen(true); },
            onMove: () => setScreen({kind: 'browse', path: '/storage/emulated/0/Document', for: 'backup'}),
            onRestore: async () => {
              const dir = settings.backupDir || DEFAULT_BACKUP_DIR;
              if (await readBackup(dir)) await restoreFromFolder(dir);
              else setScreen({kind: 'browse', path: null, for: 'restore'});
            },
          }}
        />
      </ModalCard>
    );
  }


  // ----- how to use PurrinkShelf: guides you can search -----
  if (view.kind === 'help') {
    const tid = view.topic;
    const topic = HELP.find(t => t.id === tid);
    return shell(
      <>
        <Header title="How to use PurrinkShelf" left="Back" onLeft={() => { setScreen(beforeHelp.current); closedLayer(); }} />
        <HelpPage q={helpQ} setQ={setHelpQ} onOpen={t => setScreen({kind: 'help', topic: t.id})} />
        {topic ? (
          <ModalCard onOutside={() => setScreen({kind: 'help'})}>
            <CardHeader title="" onBack={() => setScreen({kind: 'help'})} onClose={() => setScreen({kind: 'help'})} />
            <ScrollView contentContainerStyle={{padding: px(24)}}>
              <View style={{flexDirection: 'row', alignItems: 'center', marginBottom: px(16)}}>
                <View style={st.libIcon}><Icon name={topic.icon as IconName} size={px(32)} /></View>
                <Text style={[st.h2, {flex: 1, marginTop: 0, marginBottom: 0}]}>{topic.title}</Text>
              </View>
              {topic.steps.map((t, i) => (
                <View key={i} style={st.helpStep}>
                  <View style={st.helpNum}><Text style={st.helpNumText}>{i + 1}</Text></View>
                  <Text style={[st.para, {flex: 1, fontSize: px(19), marginBottom: 0}]}>{t}</Text>
                </View>
              ))}
              <Text style={[st.small, {marginTop: px(18)}]}>Related</Text>
              <View style={st.pillWrap}>
                {searchHelp(topic.words.split(' ').slice(0, 2).join(' ')).concat(HELP).filter((x, i, a) => x.id !== topic.id && a.indexOf(x) === i).slice(0, 3).map(x => (
                  <Pill key={x.id} label={x.title} onPress={() => setScreen({kind: 'help', topic: x.id})} />
                ))}
              </View>
            </ScrollView>
          </ModalCard>
        ) : null}
        {taskbar('home')}
      </>,
    );
  }

  // ----- home: search, recent searches, recently read, genres -----
  if (view.kind === 'home') {
    return shell(
      <>
        <Header title="" onHelp={() => setScreen({kind: 'help'})} right={<IconBtn bare name="gear" label="Settings" onPress={() => setShowSettings(true)} iconSize={px(30)} style={{marginRight: px(4)}} />} />
        <View style={st.brand} pointerEvents="none">
          <Icon name="logo" size={px(34)} />
          <Text style={st.brandText}>PurrinkShelf</Text>
        </View>
        <Home
          libs={libs}
          index={index}
          ready={indexReady}
          recent={recentFound()}
          genres={genreCards()}
          searches={app.searches}
          paging={settings.paging}
          grid={isGrid('search')}
          setGrid={setGridFor('search')}
          cover={xCover}
          wantCovers={wantCovers}
          onSearched={rememberSearch}
          onForgetSearch={q => changeApp(a => ({...a, searches: q ? a.searches.filter(x => x !== q) : []}))}
          onOpen={x => goBook(x, 'home')}
          onFound={f => goBook(snapOf(f), 'home')}
          onGenre={goGenre}
          onViewAll={what => setScreen({kind: 'gallery', what})}
          onLibrary={l => openLibrary(l)}
          onAddLibrary={addLibrary}
        />
        {taskbar('home')}
      </>,
    );
  }

  // ----- "view all" pages for Home rows -----
  if (view.kind === 'gallery') {
    const items =
      view.what === 'recent'
        ? recentFound().map(r => ({key: r.x.lib + r.x.key, title: r.x.title, sub: r.x.vol ? `Vol ${r.x.vol}` : r.x.libName, cover: r.x.cover, f: r.f, onPress: () => goBook(r.x, 'home')}))
        : genreCards().map(g => ({key: g.name, title: g.name, sub: `${g.count} book${g.count === 1 ? '' : 's'}`, cover: g.f ? xCover(g.f) : null, f: g.f, onPress: () => goGenre(g.name)}));
    return shell(
      <>
        <Header title={view.what === 'recent' ? 'Recently read' : 'Explore by genre'} left="Home" onLeft={() => setScreen({kind: 'home'})} />
        <Gallery items={items} label={view.what === 'recent' ? `${items.length} book${items.length === 1 ? '' : 's'}` : `${items.length} genres`} paging={settings.paging} grid={isGrid('gallery')} setGrid={setGridFor('gallery')} wantCovers={wantCovers} />
        {taskbar('home')}
      </>,
    );
  }

  // ----- profile: numbers about your reading, notes and quotes, wishlist -----
  if (view.kind === 'profile') {
    return shell(
      <>
        <Header title="Profile" onHelp={() => setScreen({kind: 'help', topic: 'profile'})} right={<IconBtn bare name="gear" label="Settings" onPress={() => setShowSettings(true)} iconSize={px(30)} style={{marginRight: px(4)}} />} />
        <ProfilePage
          index={index}
          days={app.days || []}
          wishes={(app.wishlist || []).length}
          onQuotes={() => setScreen({kind: 'quotes'})}
          onWish={() => { wishBack.current = {kind: 'profile'}; setScreen({kind: 'wishlist'}); }}
          onGenre={goGenre}
          onFilter={goFlag}
          parts={settings.profile}
          goal={settings.goal}
        />
        {taskbar('profile')}
      </>,
    );
  }
  if (view.kind === 'quotes') {
    return shell(
      <>
        <Header title="Notes and quotes" left="Profile" onLeft={() => setScreen({kind: 'profile'})} />
        <QuotesPage index={index} cover={xCover} onOpen={f => goBook(snapOf(f), 'quotes')} />
        {taskbar('profile')}
      </>,
    );
  }
  if (view.kind === 'wishlist') {
    return shell(
      <>
        <Header title="Wishlist" left="Back" onLeft={() => setScreen(wishBack.current)} />
        <WishlistPage wishes={app.wishlist || []} onChange={w => changeApp(a => ({...a, wishlist: w}))} />
        {taskbar(wishBack.current.kind === 'bookmarks' ? 'bookmarks' : wishBack.current.kind === 'new' ? 'new' : 'profile')}
      </>,
    );
  }

  // ----- newly added: books still waiting for a genre/tag or a summary -----
  if (view.kind === 'new') {
    return shell(
      <>
        <Header title="Newly added" right={libs.length ? <IconBtn bare name="refresh" label="Refresh all libraries" onPress={() => refreshAll()} iconSize={px(28)} style={{marginRight: px(4)}} /> : null} />
        <NewList waiting={app.wishlist || []} onWaiting={() => { wishBack.current = {kind: 'new'}; setScreen({kind: 'wishlist'}); }} onAllSeen={markAllSeen} items={fresh} libs={libs} ready={indexReady} paging={settings.paging} grid={isGrid('new')} setGrid={setGridFor('new')} cover={xCover} wantCovers={wantCovers} onEdit={goEdit} onOpen={f => goBook(snapOf(f), 'new')} />
        {taskbar('new')}
      </>,
    );
  }

  // ----- collections: a grid of collections; open one to see its books -----
  if (view.kind === 'bookmarks') {
    const all = [
      {id: 'bookmarks', name: 'Bookmarks', items: app.bookmarks.map(x => ({key: x.lib + x.key, cover: x.cover || null, title: x.title}))},
      ...collections.map(c => {
        const fs = index.filter(f => inCollection(c, factsOf(f)));
        return {id: c.id, name: c.name, found: fs, items: fs.map(f => ({key: f.lib.path + f.book.key, cover: xCover(f), title: shownTitle(f.book, f.meta)}))};
      }),
    ];
    const cur = colSel ? all.find(c => c.id === colSel) : undefined;
    const coll = cur ? collections.find(c => c.id === cur.id) : undefined;
    const back = () => { setColSel(null); setColEdit(false); setColDrop(false); };
    if (!cur) {
      wantCovers(all.flatMap(c => ((c as any).found || []).slice(0, 4)));
      return shell(
        <>
          <Header title="Collections" right={<IconBtn bare name="plus" label="New collection" onPress={() => setScreen({kind: 'coledit', id: null})} iconSize={px(28)} style={{marginRight: px(4)}} />} />
          <CollectionGrid
            items={[
              ...all.map(c => ({id: c.id, name: c.name, count: c.items.length, covers: c.items.slice(0, 4).map(i => ({cover: i.cover, title: i.title})), auto: !!collections.find(x => x.id === c.id)?.rules.length, pic: collections.find(x => x.id === c.id)?.cover})),
              {id: ':wishlist', name: 'Wishlist', count: 0, covers: [], auto: false, icon: 'wish' as IconName, sub: `${(app.wishlist || []).length} to find`},
            ]}
            onOpen={id => {
              if (id === ':wishlist') { wishBack.current = {kind: 'bookmarks'}; return setScreen({kind: 'wishlist'}); }
              setColSel(id);
              setColEdit(false);
            }}
            onNew={() => setScreen({kind: 'coledit', id: null})}
          />
          {taskbar('bookmarks')}
        </>,
      );
    }
    const members = (cur as any).found as Found[] | undefined;
    if (members) wantCovers(members.slice(0, 12));
    return shell(
      <>
        <View style={st.header}>
          <View style={{minWidth: px(110), flexDirection: 'row'}}>
            <IconBtn bare name="back" label="All collections" onPress={back} iconSize={px(30)} />
          </View>
          <Pressable style={{flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center'}} onPress={() => setColDrop(!colDrop)} accessibilityLabel="Choose a collection">
            <Text style={st.headerName} numberOfLines={1}>{cur.name}</Text>
            <Icon name={colDrop ? 'up' : 'down'} size={px(24)} />
          </Pressable>
          <View style={{minWidth: px(110), flexDirection: 'row', justifyContent: 'flex-end'}}>
            <IconBtn name={colEdit ? 'check' : 'edit'} dark={colEdit} label={colEdit ? 'Done editing' : `Edit ${cur.name}`} onPress={() => setColEdit(!colEdit)} style={{marginRight: px(8)}} />
            <CloseBtn />
          </View>
        </View>
        {colEdit ? (
          <View style={st.editBar}>
            <Text style={[st.small, {flex: 1, color: BLACK}]}>{cur.id === 'bookmarks' ? 'Tap ✕ to remove a bookmark.' : 'Tap ✕ to take a book out.'}</Text>
            {coll ? <Btn small icon="filter" label="Rules and name" onPress={() => setScreen({kind: 'coledit', id: coll.id})} /> : null}
          </View>
        ) : null}
        {coll ? (
          <>
            <Toolbar text={`${cur.items.length} book${cur.items.length === 1 ? '' : 's'}${coll.rules.length ? '  ·  adds books by itself' : ''}`} grid={isGrid('collection')} setGrid={setGridFor('collection')} />
            <Collection
              key={coll.id + isGrid('collection') + colEdit}
              grid={isGrid('collection')}
              top={px(64) + (colEdit ? px(58) : 0) + px(60)}
              paging={settings.paging}
              empty={coll.rules.length ? 'No books fit this collection yet. Tap the pencil, then Rules and name, to change what it collects.' : 'Empty. Add books from a book page (the collections button), or tap the pencil to add rules.'}
              items={(members || []).map(f => ({
                key: f.lib.path + f.book.key,
                title: shownTitle(f.book, f.meta),
                sub: [f.meta.reading ? `${readLabel(f.meta.reading.state)} · ${day(f.meta.reading.at)}` : '', f.book.folder || f.lib.name].filter(Boolean).join('  ·  '),
                cover: xCover(f),
                pills: f.meta.genres,
                onPress: () => goBook(snapOf(f), 'bookmarks'),
                action: colEdit ? {icon: 'close' as IconName, label: `Take out of ${coll.name}`, onPress: () => toggleIn(coll, f.lib, f.book.key, false)} : undefined,
              }))}
            />
          </>
        ) : (
          <SnapList
            key={String(colEdit)}
            items={app.bookmarks}
            libs={libs}
            paging={settings.paging}
            grid={isGrid('bookmarks')}
            setGrid={setGridFor('bookmarks')}
            top={colEdit ? px(58) : 0}
            empty="No bookmarks yet. Open a book and tap Bookmark to keep it here."
            onOpen={x => goBook(x, 'bookmarks')}
            onRemove={colEdit ? x => changeApp(a => ({...a, bookmarks: a.bookmarks.filter(y => !same(y, x.lib, x.key))})) : undefined}
          />
        )}
        {taskbar('bookmarks')}
        {colDrop ? (
          <CategorySheet
            title="Collections"
            even
            allLabel="All collections"
            tree={all.map(c => ({name: c.id, label: c.name, depth: 0, count: c.items.length}))}
            total={all.length}
            current={cur.id}
            onPick={id => { setColDrop(false); setColEdit(false); setColSel(id); }}
            onClose={() => setColDrop(false)}
          />
        ) : null}
      </>,
    );
  }

  // ----- make or change a collection: hand-picked books and rules that add books by themselves -----
  if (view.kind === 'coledit') {
    const vid = view.id;
    const existing = vid ? collections.find(c => c.id === vid) : null;
    const values = (f: RuleField): string[] => {
      const uniq = (l: string[]) => Array.from(new Set(l.filter(Boolean))).sort((a, b) => a.localeCompare(b));
      if (f === 'genre') return uniq(index.flatMap(x => x.meta.genres || []));
      if (f === 'tag') return uniq(index.flatMap(x => x.meta.tags || []));
      if (f === 'category') return uniq(index.flatMap(x => catsOf(x.book, x.meta)));
      if (f === 'status') return [...allStates().map(r => r.label), 'No status'];
      if (f === 'language') return uniq(index.map(x => x.meta.language || ''));
      if (f === 'fav') return ['Yes', 'No'];
      if (f === 'library') return libs.map(l => l.name);
      if (f === 'author') return uniq(index.map(x => authorOf(x.book, x.meta) || ''));
      return [];
    };
    const cid = view.id;
    return shell(
      <>
        <CollectionEditor
          key={cid || 'new'}
          start={existing || null}
          values={values}
          count={c => index.filter(f => inCollection(c, factsOf(f))).length}
          onCancel={() => setScreen({kind: 'bookmarks'})}
          onPickPicture={pickCover}
          onSave={c => {
            changeCollections(list => (list.some(x => x.id === c.id) ? list.map(x => (x.id === c.id ? c : x)) : [...list, c]));
            setColSel(c.id);
            setColEdit(false);
            setScreen({kind: 'bookmarks'});
          }}
          onDelete={existing ? () => { changeCollections(list => list.filter(x => x.id !== existing.id)); setColSel(null); setScreen({kind: 'bookmarks'}); } : undefined}
        />
      </>,
    );
  }

  // ----- leave folders or files out of a library -----
  if (view.kind === 'exclude') {
    const vpath = view.path;
    const vlib = view.lib;
    const l = libs.find(x => x.path === vlib);
    if (l) {
      const setExclude = async (ex: string[]) => {
        const n = libs.map(x => (x.path === l.path ? {...x, exclude: ex} : x));
        setLibs(n);
        await saveLibraries(n);
        if (lib?.path === l.path) setLib({...l, exclude: ex});
      };
      return shell(
        <ExcludePage
          lib={l}
          path={vpath}
          onGo={p => setScreen({kind: 'exclude', lib: l.path, path: p})}
          setExclude={setExclude}
          onDone={() => { setScreen({kind: 'libraries'}); refreshAll(l); }}
        />,
      );
    }
  }

  // ----- data and storage (Mihon-style): libraries, refresh, remove, missing books -----
  // ----- books whose files are gone, but whose details are kept -----
  if (view.kind === 'missing') {
    const dataOf = (l: Lib) => (l.path === lib?.path ? {books, meta} : libData[l.path]);
    const items = libs.flatMap(l => { const d = dataOf(l); return d ? missingBooks(d.meta).map(b => ({l, b, m: d.meta.books[b.key] || {}})) : []; });
    const forget = async (list: {l: Lib; b: Book}[]) => {
      for (const l of libs) {
        const keys = list.filter(x => x.l.path === l.path).map(x => x.b.key);
        if (!keys.length) continue;
        const d = dataOf(l);
        if (!d) continue;
        const m: MetaStore = {...d.meta, books: {...d.meta.books}, missing: {...(d.meta.missing || {})}};
        keys.forEach(k => { delete m.books[k]; delete m.missing![k]; });
        await saveMeta(l.path, m, d.books);
        setLibData(x => ({...x, [l.path]: {books: d.books, meta: m}}));
        if (l.path === lib?.path) setMeta(m);
      }
    };
    return shell(
      <>
        <Header title="Missing links" left="Data and storage" onLeft={() => setScreen({kind: 'libraries'})} />
        <MissingList items={items} paging={settings.paging} onForget={x => forget([x])} onForgetAll={() => forget(items)} onOpen={x => { if (lib?.path === x.l.path) setScreen({kind: 'book', key: x.b.key, from: 'library'}); else openLibrary(x.l, {kind: 'book', key: x.b.key, from: 'library'}); }} />
      </>,
    );
  }

  // ----- folder browser -----
  if (view.kind === 'browse') {
    const purpose = view.for;
    return shell(
      <FolderBrowser
        path={view.path}
        onGo={p => setScreen({kind: 'browse', path: p, for: purpose})}
        onCancel={() => setScreen(libs.length || purpose ? {kind: 'libraries'} : {kind: 'home'})}
        title={view.for === 'backup' ? 'Where to keep the backup' : view.for === 'restore' ? 'Folder with the backup' : undefined}
        onPick={
          view.for === 'backup'
            ? p => {
                changeSettings({backupDir: p});
                say(`The backup is now kept in ${p.replace('/storage/emulated/0/', '')}`);
                setScreen({kind: 'libraries'});
              }
            : view.for === 'restore'
              ? async p => { if (await restoreFromFolder(p)) setScreen({kind: 'libraries'}); }
              : useFolder
        }
        onBookPicker={view.for ? undefined : addFromBook}
        knownRoots={knownRoots}
      />,
    );
  }

  // ----- after picking a book: which folder above it is the library? -----
  if (view.kind === 'pickroot') {
    const parts = view.file.split('/');
    const base = view.file.startsWith('/storage/emulated/0/') ? 4 : 3; // stop at the storage root
    const folders: string[] = [];
    for (let i = parts.length - 1; i >= base; i--) folders.unshift(parts.slice(0, i).join('/'));
    const rootLabel = base === 4 ? 'Supernote' : 'SD card';
    return shell(
      <>
        <Header title="Which folder is the library?" left="Cancel" onLeft={() => setScreen(libs.length ? {kind: 'libraries'} : {kind: 'home'})} />
        <View style={[st.pad, {flex: 1}]}>
          <Text style={[st.para, {fontSize: px(18)}]}>{'Tap the folder that holds all the books for this library. Its subfolders become filters.'}</Text>
          {folders.map((f, i) => (
            <Pressable key={f} onPress={() => useFolder(f)} style={[st.folderRow, {paddingLeft: px(10) + i * px(22), flexDirection: 'row', alignItems: 'center'}]}>
              <Icon name="folder-plus" size={px(26)} />
              <View style={{flex: 1, marginLeft: px(12)}}>
                <Text style={st.folderName} numberOfLines={1}>{i === 0 ? `${rootLabel}  ›  ${f.split('/').pop()}` : f.split('/').pop()}</Text>
              </View>
              <Icon name="check" size={px(24)} />
            </Pressable>
          ))}
          <Text style={[st.small, {marginTop: px(14)}]} numberOfLines={2}>{`You picked: ${parts[parts.length - 1]}`}</Text>
          <Btn small icon="library" label="Browse folders instead" onPress={() => setScreen({kind: 'browse', path: null})} style={{marginTop: px(18)}} />
        </View>
      </>,
    );
  }

  // ----- library: filter panel (Genre, Tags, More) + books or folders; category picked at the top -----
  const grid2 = grid && !settings.libFolders;
  const showFilters = settings.showFilters && !settings.libFolders;
  const sideW = showFilters ? Math.round(W * 0.34) : 0;
  const per = grid2 ? GRID_PER_PAGE : LIST_PER_PAGE;
  const pages = Math.max(1, Math.ceil(results.length / per));
  const pg = Math.min(page, pages);
  const chunk = results.slice((pg - 1) * per, pg * per);
  if (!settings.libFolders) scheduleCovers(chunk.filter(b => !b.missing));
  const resW = W - sideW;
  const sepAo3 = settings.ao3 === 'separate' && shelf.some(b => meta.books[b.key]?.ao3);
  const quickH = settings.quick.length || sepAo3 ? px(48) : 0;
  const avail = H - px(64) - px(58) - px(64) - TASK_H - quickH;
  const active = Object.keys(tags).length;
  const badgeOf = (b: Book) => (b.missing ? 'MISSING LINK' : undefined);
  const isNewB = (b: Book) => settings.badges.newBadge && !!meta.newKeys?.includes(b.key);
  const sortName: {[k in SortBy]: string} = {title: 'Title', read: 'Last read', added: 'Date added', vols: 'Volumes', category: 'Category', author: 'Author', rating: 'Rating'};
  const clearAll = () => { setTags({}); setPage(1); };
  const inView = shelf.filter(inCat);
  const tagCount = (k: string) => inView.filter(b => keysOf(b).includes(k) && matches(b, tags, k)).length;
  const allAuthors = Array.from(new Set(shelf.map(b => authorOf(b, meta.books[b.key]) || '').filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const allWarnings = settings.warnings ? Array.from(new Set(shelf.flatMap(b => meta.books[b.key]?.warnings || []))).sort((a, b) => a.localeCompare(b)) : [];
  const hasPaper = shelf.some(b => b.ext === 'paper');
  const hasLoan = shelf.some(b => meta.books[b.key]?.loan);
  // Paper / E-book only when there are paper books; Lent or borrowed only when something is
  const shownFlags = FLAGS.filter(f => (f.k !== 'f:missing' || missingHere.length || tags[f.k]) && (!['f:paper', 'f:ebook'].includes(f.k) || hasPaper) && (f.k !== 'f:loan' || hasLoan));
  // the Filters panel: the tabs you chose (Settings › Filters), AO3's own tabs when there are AO3 works
  const keyMap = new Map<string, string[]>();
  const kOf = (b: Book) => { let k = keyMap.get(b.key); if (!k) { k = keysOf(b); keyMap.set(b.key, k); } return k; };
  const namesFor = (k: string): string[] => {
    if (k === 'f') return shownFlags.map(f => f.k);
    const set = new Set<string>();
    shelf.forEach(b => kOf(b).forEach(x => { if (x.startsWith(k + ':')) set.add(x.slice(k.length + 1)); }));
    let list = Array.from(set);
    if (k.length === 1 && 'RFSH'.includes(k) && settings.ao3Keep.hideSingles) list = list.filter(n => shelf.filter(b => kOf(b).includes(`${k}:${n}`)).length > 1);
    return list;
  };
  const hasAo3 = shelf.some(b => meta.books[b.key]?.ao3);
  const ao3View = settings.ao3 === 'separate' && hasAo3 && ao3Only;
  const kinds = (ao3View ? ['R', 'F', 'S', 'H', 't', 'w', 'f'] : settings.filterTabs.filter(k => !'RFSH'.includes(k) || hasAo3))
    .filter(k => k !== 'w' || allWarnings.length || hasAo3)
    .filter(k => k === 'f' || namesFor(k).length || ['g', 't'].includes(k));
  const kindNow = kinds.includes(fKind) ? fKind : kinds[0] || 'g';
  const order = settings.filterOrder;
  const sortNames = (k: string, list: string[]) => {
    if (k === 'f') return list;
    const key = (n: string) => `${k}:${n}`;
    const alpha = (x: string, y: string) => x.localeCompare(y, undefined, {sensitivity: 'base'});
    if (order === 'count') return [...list].sort((x, y) => tagCount(key(y)) - tagCount(key(x)) || alpha(x, y));
    if (order === 'tapped') return [...list].sort((x, y) => (settings.tapped[key(y)] || 0) - (settings.tapped[key(x)] || 0) || alpha(x, y));
    return [...list].sort(alpha);
  };
  const findQ = fFind.trim().toLowerCase();
  const fNames = sortNames(kindNow, namesFor(kindNow)).filter(n => !findQ || (kindNow === 'f' ? flagLabel(n) : n).toLowerCase().includes(findQ));
  const compact = ao3View || settings.compactTags;
  const letterOf = (n: string) => { const c = n.trim().charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; };
  const withHeads = kindNow !== 'f' && order === 'alpha' && !compact && fNames.length > 8;
  // laid out by height: names (40), letter headings (30); chips wrap in lines
  type FItem = {h: number; head?: string; names?: string[]};
  const items: FItem[] = [];
  const innerW = sideW - px(20);
  if (compact) {
    const chipW = (n: string) => (n.length + String(tagCount(`${kindNow}:${n}`)).length + 1) * px(13) * 0.56 + px(22);
    let line: string[] = [], used = 0;
    fNames.forEach(n => {
      const w = chipW(n);
      if (used + w > innerW && line.length) { items.push({h: px(34), names: line}); line = []; used = 0; }
      line.push(n); used += w;
    });
    if (line.length) items.push({h: px(34), names: line});
  } else {
    let last = '';
    fNames.forEach(n => {
      if (withHeads && letterOf(n) !== last) { last = letterOf(n); items.push({h: px(30), head: last}); }
      items.push({h: px(40), names: [n]});
    });
  }
  const fixedTop = px(10) + px(36) + px(46) + (kinds.length > 4 ? px(38) * (Math.ceil(kinds.length / 3) - 1) : 0) + px(48) + (kindNow === 'f' ? px(24) : px(40) + px(24));
  // the list's real height once laid out (measured), so a page never runs under the arrows
  const listH = (fListH || H - px(64) - fixedTop - px(64) - TASK_H - px(10)) - px(4);
  const fPages: FItem[][] = [[]];
  { let u = 0; items.forEach(it => {
    if (u + it.h > listH && fPages[fPages.length - 1].length) {
      // a letter heading never sits alone at the bottom: it moves to the next page with its names
      const cur = fPages[fPages.length - 1];
      const carry = cur.length > 1 && cur[cur.length - 1].head ? [cur.pop()!] : [];
      fPages.push(carry); u = carry.reduce((a, x) => a + x.h, 0);
    }
    fPages[fPages.length - 1].push(it); u += it.h; }); }
  const tPages = fPages.length;
  const tp = Math.min(tPage, tPages);
  const letters = new Set(fNames.map(letterOf));
  const pageOfLetter = (L: string) => fPages.findIndex(pg => pg.some(it => it.head === L || (!withHeads && it.names?.some(n => letterOf(n) === L)))) + 1;
  const cycleTag = (t: string) => {
    const n = {...tags};
    if (!n[t]) n[t] = 1;
    else if (n[t] === 1) n[t] = -1;
    else delete n[t];
    setTags(n);
    setPage(1);
    if (!t.startsWith('f:')) changeSettings({tapped: {...settings.tapped, [t]: (settings.tapped[t] || 0) + 1}});
  };
  const flagLabel = (k: string) => FLAGS.find(f => f.k === k)?.label || k;
  const kindOn = (k: string) => Object.keys(tags).filter(t => t.startsWith(k + ':')).length;

  let content: React.ReactNode;
  if (!shelf.length) {
    content = lib && scanning[lib.path]
      ? <Text style={[st.para, {padding: px(10)}]}>Looking for books in this folder…</Text>
      : <Text style={[st.para, {padding: px(10)}]}>No books found in this folder. PurrinkShelf looks for EPUB, PDF, CBZ, FB2, XPS, MOBI and TXT files (folders starting with _ or . are skipped).</Text>;
  } else if (!results.length) {
    content = (
      <View style={{padding: px(10)}}>
        <Text style={st.para}>No books match these filters.</Text>
        <Btn small icon="close" label="Clear filters" onPress={clearAll} />
      </View>
    );
  } else if (!grid2) {
    const rowH = Math.floor(avail / LIST_PER_PAGE);
    const ch = rowH - px(14);
    content = chunk.map(b => {
      const m = metaOf(b);
      const cats = catsOf(b, m);
      const sub = [
        settings.badges.vols && b.vols.length > 1 ? `${b.vols.length} vols` : '',
      ].filter(Boolean).join('  ·  ');
      const stars = ratingOf(m);
      const noted = settings.badges.notes && m.notes?.length ? m.notes : null;
      const side = !!(stars || noted); // the right-hand column: notes on top, rating under
      const au = authorOf(b, m);
      const dups = lib ? dupOf(lib.path, b.key) : [];
      // the description gets whatever height is left, in whole lines (never a line cut in half)
      const titleLines = (titleOf(b).length + (sub ? sub.length * 0.8 + 3 : 0)) * px(18) * 0.55 > resW - Math.round((ch * 2) / 3) - px(40) - (dups.length ? px(44) : 0) ? 2 : 1;
      const left = rowH - px(14) - titleLines * px(22) - (au ? px(19) : 0) - px(34);
      const teaserLines = Math.max(0, Math.min(2, Math.floor(left / px(19))));
      return (
        <Pressable key={b.key} style={[st.row, {height: rowH}]} onPress={() => setScreen({kind: 'book', key: b.key})}>
          <Cover uri={coverUri(b)} w={Math.round((ch * 2) / 3)} h={ch} title={titleOf(b)} isNew={isNewB(b)} badge={badgeOf(b)} />
          <View style={st.rowText}>
            <View style={{flexDirection: 'row', alignItems: 'flex-start'}}>
              <Text style={[st.rowTitle, {flex: 1}]} numberOfLines={2}>
                {titleOf(b)}
                {sub ? <Text style={st.small}>{`  · ${sub}`}</Text> : null}
              </Text>
              {dups.length ? (
                // the same book is in this folder twice: tap to go to the other one
                <Pressable onPress={() => setScreen({kind: 'book', key: dups[0].book.key})} style={st.dupMark} hitSlop={px(6)} accessibilityLabel="Go to the other copy">
                  <Text style={st.dupMarkText}>{`${dups.length + 1}×`}</Text>
                </Pressable>
              ) : null}
            </View>
            {au ? <Text style={[st.byLineSmall, noted ? {marginRight: px(48)} : null]} numberOfLines={1}>{au}</Text> : null}
            <View style={st.pillLine}>
              {(() => {
                // only whole pills: show what fits on one line, then "+N"
                const all = Array.from(new Set([...cats.slice(-1), ...(m.genres || [])]));
                const room = resW - Math.round((ch * 2) / 3) - px(40) - (side ? px(100) : 0); // the notes and stars sit at the right
                const pw = pillTinyW;
                const shown: string[] = [];
                let used = 0;
                for (let i = 0; i < all.length; i++) {
                  const more = i < all.length - 1 ? px(40) : 0;
                  if (used + pw(all[i]) + more > room) break;
                  shown.push(all[i]);
                  used += pw(all[i]);
                }
                const extra = all.length - shown.length;
                return (
                  <>
                    {shown.map((t, i) => <Pill tiny key={t + i} label={t} active={tags['g:' + t] === 1 || tags['c:' + t] === 1} />)}
                    {extra > 0 ? <Pill tiny label={`+${extra}`} /> : null}
                  </>
                );
              })()}
            </View>
            {side ? (
              // bottom right of the row: your notes as a little sticky note, your rating under it
              <View style={st.rowStars} pointerEvents="none">
                {noted ? <View style={{marginBottom: stars ? px(6) : 0, marginRight: px(3)}}><NoteMark notes={noted} /></View> : null}
                {stars ? <Stars value={stars} size={px(17)} /> : null}
              </View>
            ) : null}
            {b.missing ? (
              <Text style={st.teaser} numberOfLines={2}>{"The file isn't in the library any more. Its details are kept and come back when the file does."}</Text>
            ) : m.description && teaserLines ? (
              <Text style={[st.teaser, side ? {marginRight: px(100)} : null]} numberOfLines={teaserLines}>{m.description.replace(/\s+/g, ' ')}</Text>
            ) : null}
          </View>
        </Pressable>
      );
    });
  } else {
    const cols = showFilters ? 3 : 4;
    const cellH = Math.floor(avail / (GRID_PER_PAGE / cols));
    const ch = Math.min(cellH - px(52), Math.round((resW / cols - px(16)) * 1.5));
    const rows = [];
    for (let i = 0; i < chunk.length; i += cols) {
      rows.push(
        <View key={i} style={{flexDirection: 'row', height: cellH}}>
          {Array.from({length: cols}, (_, j) => {
            const b = chunk[i + j];
            return (
              <View key={j} style={st.gridCell}>
                {b && (
                  <Pressable onPress={() => setScreen({kind: 'book', key: b.key})} style={{alignItems: 'center', width: '100%'}}>
                    <Cover uri={coverUri(b)} w={Math.round((ch * 2) / 3)} h={ch} title={titleOf(b)} isNew={isNewB(b)} badge={badgeOf(b)} />
                    <Text style={st.gridTitle} numberOfLines={2}>{titleOf(b)}</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>,
      );
    }
    content = rows;
  }

  return shell(
    <>
      <View style={st.header}>
        <View style={{minWidth: px(110), flexDirection: 'row'}}>
          <View style={{paddingTop: px(6), paddingRight: px(8), marginTop: -0}}>
            <IconBtn name="sidebar" label={settings.showFilters ? 'Hide filters' : 'Show filters'} dark={settings.showFilters} onPress={() => changeSettings({showFilters: !settings.showFilters, libFolders: false})} size={px(46)} style={{borderRadius: px(12)}} />
            {!showFilters && active ? <View style={st.badge}><Text style={st.badgeText}>{active}</Text></View> : null}
          </View>
        </View>
        <Pressable style={{flex: 1, alignItems: 'center', justifyContent: 'center'}} onPress={() => setCatOpen(true)} accessibilityLabel="Choose a category">
          <View style={{flexDirection: 'row', alignItems: 'center'}}>
            <Text style={st.headerName} numberOfLines={1}>{cat || 'All'}</Text>
            <Icon name="down" size={px(24)} />
          </View>
          {libs.length > 1 && lib ? <Text style={st.small} numberOfLines={1}>{lib.name}</Text> : null}
        </Pressable>
        <View style={{minWidth: px(110), flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center'}}>
          <IconBtn bare name="help" label="How to use PurrinkShelf" onPress={() => setScreen({kind: 'help'})} iconSize={px(30)} />
          <IconBtn bare name="gear" label="Settings" onPress={() => setShowSettings(true)} iconSize={px(30)} style={{marginRight: px(4)}} />
          <CloseBtn />
        </View>
      </View>
      <View style={{flex: 1, flexDirection: 'row'}}>
        {showFilters && (
          <SwipeArea style={[st.side, {width: sideW}]}>
            <View style={{flex: 1, padding: px(10)}}>
              <View style={st.sideHead}>
                <Text style={st.sideTitle}>Filters</Text>
                <View style={{flex: 1}} />
                {active > 0 && (
                  <Pressable onPress={clearAll} hitSlop={px(8)} style={{marginRight: px(10)}}>
                    <Text style={st.clear}>Clear</Text>
                  </Pressable>
                )}
                <IconBtn name="gear" label="Filter settings" onPress={() => { setSetsAt('filters'); setShowSettings(true); }} size={px(40)} iconSize={px(22)} />
              </View>
              <View style={st.kindTabs}>
                {kinds.map((k, i) => (
                  <Pressable key={k} onPress={() => { setFKind(k); setTPage(1); setFFind(''); }} style={[st.kindTab, {paddingHorizontal: 0}, kinds.length > 4 && {flexBasis: '30%', flexGrow: 0, marginBottom: px(6)}, kindNow === k && st.btnDark]} accessibilityLabel={KIND_NAMES[k] || k}>
                    <Text style={[st.kindTabText, {fontSize: kinds.length > 4 ? px(12) : px(14)}, kindNow === k && {color: '#ffffff'}]} numberOfLines={1}>{(KIND_SHORT[k] || k) + (kindOn(k) && kindNow !== k ? '•' : '')}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={{flexDirection: 'row', alignItems: 'center', height: px(48)}}>
                <TextInput value={fFind} onChangeText={t => { setFFind(t); setTPage(1); }} placeholder={`Find ${kindNow === 'f' ? 'a filter' : 'a ' + (KIND_ONE[kindNow] || 'tag')}`} style={[st.input, {width: innerW - (kindNow !== 'f' ? px(54) : 0), marginBottom: 0, fontSize: px(15), paddingVertical: px(4), height: px(40)}]} />
                {kindNow !== 'f' ? (
                  <Pressable onPress={() => setAzOpen(true)} style={[st.pageBox, {marginLeft: px(6), marginRight: 0, minWidth: px(46)}]} accessibilityLabel="Jump to a letter">
                    <Text style={[st.pageBoxText, {fontSize: px(14)}]}>A–Z</Text>
                  </Pressable>
                ) : null}
              </View>
              {fNames.length === 0 ? (
                <Text style={st.hint}>{findQ ? 'Nothing matches.' : `No ${KIND_MANY[kindNow] || 'tags'} yet. Open a book and tap Edit to add some.`}</Text>
              ) : (
                <>
                  {kindNow !== 'f' && kindNow !== 'a' ? (
                    <View style={st.modeRow}>
                      <Text style={st.small}>Match </Text>
                      <Pill toggle label="All" active={mode === 'all'} onPress={() => { setMode('all'); setPage(1); }} />
                      <Pill toggle label="Any" active={mode === 'any'} onPress={() => { setMode('any'); setPage(1); }} />
                    </View>
                  ) : null}
                  <Text style={st.hint}>{`Tap once to include, again to exclude.${order === 'count' ? '  By most books.' : order === 'tapped' ? '  Most tapped first.' : ''}`}</Text>
                  <View style={{flex: 1, overflow: 'hidden'}} onLayout={e => { const h = Math.floor(e.nativeEvent.layout.height); if (Math.abs(h - fListH) > 2) setFListH(h); }}>
                    {(fPages[tp - 1] || []).map((it, i) => {
                      if (it.head) return <View key={'h' + it.head} style={{height: it.h, flexDirection: 'row', alignItems: 'center'}}><Text style={st.letterHeadText}>{it.head}</Text><View style={st.letterLine} /></View>;
                      if (compact) return (
                        <View key={'c' + i} style={{height: it.h, flexDirection: 'row', alignItems: 'center'}}>
                          {it.names!.map(n => {
                            const k = `${kindNow}:${n}`;
                            const stt = tags[k] || 0;
                            return (
                              <Pressable key={k} onPress={() => cycleTag(k)} style={[st.fChip, stt === 1 && st.btnDark, stt === -1 && {borderStyle: 'dashed'}]} accessibilityLabel={n}>
                                <Text style={[st.fChipText, stt === 1 && {color: '#ffffff'}, stt === -1 && {textDecorationLine: 'line-through'}]} numberOfLines={1}>{n}<Text style={[st.fChipCount, stt === 1 && {color: '#dddddd'}]}>{` ${tagCount(k)}`}</Text></Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      );
                      const t = it.names![0];
                      const k = kindNow === 'f' ? t : `${kindNow}:${t}`;
                      return <FilterRow key={k} label={kindNow === 'f' ? flagLabel(t) : t} count={tagCount(k)} state={tags[k] || 0} onPress={() => cycleTag(k)} />;
                    })}
                  </View>
                  <View style={st.gPager}>
                    <IconBtn name="back" label="Previous" disabled={tp <= 1} onPress={() => setTPage(tp - 1)} />
                    <Text style={st.small}>{`${tp} / ${tPages}`}</Text>
                    <IconBtn name="forward" label="Next" disabled={tp >= tPages} onPress={() => setTPage(tp + 1)} />
                  </View>
                </>
              )}
            </View>
            {azOpen ? (
              <View style={[st.inPanel, {top: px(120), bottom: undefined, left: px(6), right: px(6)}]}>
                <View style={{flexDirection: 'row', alignItems: 'center', marginBottom: px(8)}}>
                  <Text style={[st.rowTitle, {flex: 1}]}>Jump to</Text>
                  <IconBtn name="close" label="Close" onPress={() => setAzOpen(false)} size={px(40)} />
                </View>
                <View style={{flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between'}}>
                  {'ABCDEFGHIJKLMNOPQRSTUVWXYZ#'.split('').map(L => {
                    const has = letters.has(L);
                    return (
                      <Pressable key={L} disabled={!has} onPress={() => { setFFind(''); setTPage(Math.max(1, pageOfLetter(L))); setAzOpen(false); }} style={[st.azKey, !has && {borderColor: '#bbbbbb'}]} accessibilityLabel={`Letter ${L}`}>
                        <Text style={[st.azKeyText, !has && {color: '#bbbbbb'}]}>{L}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={[st.hint, {marginTop: px(6), marginBottom: 0}]}>Grey letters have nothing under them.</Text>
              </View>
            ) : null}
          </SwipeArea>
        )}
        <View style={{flex: 1}}>
      <View style={st.resBar}>
        <Pressable onPress={() => setSheet('sort')} style={{flex: 1}} accessibilityLabel="Sort">
          <Text style={st.resCount} numberOfLines={1}>
            {settings.libFolders ? 'Folders' : `${results.length} book${results.length === 1 ? '' : 's'}`}
            <Text style={st.small}>{settings.libFolders ? '' : `  ·  ${sortName[settings.sort.by]} ${settings.sort.asc ? '↑' : '↓'}`}</Text>
          </Text>
        </Pressable>
        {active && !showFilters ? <Pill small label="Clear  ✕" onPress={clearAll} /> : null}
        <View style={{flexDirection: 'row'}}>
          <IconBtn name="plus" label="Add a book" onPress={() => setPaperOpen(true)} size={px(42)} style={{marginRight: px(8), borderRadius: px(10)}} />
          <ViewIcon kind="list" on={!grid && !settings.libFolders} onPress={() => { changeSettings({libraryGrid: false, libFolders: false}); setPage(Math.floor(((pg - 1) * per) / LIST_PER_PAGE) + 1); }} />
          <ViewIcon kind="grid" on={grid && !settings.libFolders} onPress={() => { changeSettings({libraryGrid: true, libFolders: false}); setPage(Math.floor(((pg - 1) * per) / GRID_PER_PAGE) + 1); }} />
          <IconBtn name="folder" label="Folder view" dark={settings.libFolders} onPress={() => changeSettings({libFolders: !settings.libFolders})} size={px(42)} style={{marginLeft: px(8), borderRadius: px(10)}} />
        </View>
      </View>
      {quickH ? (
        <View style={st.quickRow}>
          {sepAo3 ? (
            <View style={{flexDirection: 'row', marginRight: px(10)}}>
              <Pill toggle small label="Books" active={!ao3Only} onPress={() => { setAo3Only(false); setTags({}); setPage(1); setFKind('g'); }} />
              <Pill toggle small label="AO3" active={ao3Only} onPress={() => { setAo3Only(true); setTags({}); setPage(1); setFKind('F'); }} />
            </View>
          ) : null}
          {settings.quick.length ? <Text style={[st.small, {marginRight: px(6)}]}>Quick:</Text> : null}
          {settings.quick.map(k => (
            <Pill toggle small key={k} label={k.startsWith('f:') ? FLAGS.find(f => f.k === k)?.label || k : k.slice(k.indexOf(':') + 1)} active={tags[k] === 1} onPress={() => { const n = {...tags}; if (n[k] === 1) delete n[k]; else n[k] = 1; setTags(n); setPage(1); }} />
          ))}
        </View>
      ) : null}
      {settings.libFolders && lib ? (
        <FolderView
          key={lib.path}
          books={books}
          libName={lib.name}
          title={titleOf}
          cover={coverUri}
          wantCovers={scheduleCovers}
          avail={avail}
          onOpen={b => setScreen({kind: 'book', key: b.key})}
          onMakeSeries={d => regroup(lib, m => ({...m, series: {...(m.series || {}), [d]: true}})).then(() => say(`"${d.split('/').pop()}" is now one book`))}
          onSplit={b => regroup(lib, m => {
            if (b.series === 'group') { const g = {...(m.groups || {})}; delete g[b.key.replace(/^group:/, '')]; return {...m, groups: g}; }
            return {...m, series: {...(m.series || {}), [b.dir]: false}};
          }).then(() => say(`Split "${titleOf(b)}" into ${b.files.length} books`))}
          onCombine={(list, t) => regroup(lib, m => {
            const rel = (f: string) => f.slice(lib.path.length + 1);
            const id = Date.now().toString(36);
            return {...m, groups: {...(m.groups || {}), [id]: {title: t, files: list.flatMap(x => x.files.map(rel))}}};
          }).then(() => say(`Combined ${list.length} books into "${t}"`))}
        />
      ) : (
        <>
          <View style={{flex: 1, paddingHorizontal: px(10)}}>{content}</View>
          <View style={st.pager}>
            <IconBtn name="back" label="Previous page" disabled={pg <= 1} onPress={() => setPage(pg - 1)} />
            <Text style={st.pageText}>{`${pg} / ${pages}`}</Text>
            <IconBtn name="forward" label="Next page" disabled={pg >= pages} onPress={() => setPage(pg + 1)} />
          </View>
        </>
      )}
        </View>
      </View>
      {taskbar('library')}
      {catOpen ? (
        <CategorySheet
          tree={catTree}
          total={shelf.length}
          current={cat}
          onPick={c => { setCat(c); setPage(1); setCatOpen(false); }}
          libs={libs}
          lib={lib}
          onLib={l => { setCatOpen(false); if (l.path !== lib?.path) openLibrary(l); }}
          onClose={() => setCatOpen(false)}
        />
      ) : null}
      {sheet ? (
        <LibrarySheet
          only={['sort', 'display']}
          tab={sheet === 'display' ? 'display' : 'sort'}
          setTab={setSheet}
          onClose={() => setSheet(null)}
          tags={tags}
          setTags={t => { setTags(t); setPage(1); }}
          mode={mode}
          setMode={setMode}
          count={k => shelf.filter(b => keysOf(b).includes(k) && matches(b, tags, k)).length}
          hasMissing={missingHere.length > 0}
          cats={allCats}
          genres={allGenres}
          tagNames={allTags}
          settings={settings}
          change={changeSettings}
          shown={results.length}
        />
      ) : null}
    </>,
  );
}

/** "volumes", "chapters", "parts"… from how the files are named */
const partsWord = (vols: Vol[]) => {
  const k = Array.from(new Set(vols.map(v => v.kind || 'Vol')));
  if (k.length !== 1) return 'parts';
  return ({Vol: 'volumes', Part: 'parts', Ch: 'chapters', Ep: 'episodes', Book: 'books', Lesson: 'lessons', Module: 'modules', Unit: 'units', Arc: 'arcs', Season: 'seasons'} as {[k: string]: string})[k[0]] || 'parts';
};
const starText = (r: number) => '★'.repeat(Math.floor(r)) + (r % 1 ? '½' : '') + '☆'.repeat(5 - Math.ceil(r));
const day = (t: number) => new Date(t).toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'});
const dayTime = (t: number) => new Date(t).toLocaleString(undefined, {day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit'});
/** a small mark for each reading status (shapes, since the screen has no colours) */
function StatusDot({state, light}: {state?: ReadState; light?: boolean}) {
  const c = light ? '#ffffff' : BLACK;
  const base = {width: px(16), height: px(16), borderRadius: px(8), borderWidth: 2, borderColor: c, marginRight: px(8)};
  if (!state) return <View style={[base, {borderStyle: 'dashed'}]} />;
  if (state === 'completed') return <View style={[base, {backgroundColor: c}]} />;
  if (state === 'reading' || state === 'rereading')
    return <View style={[base, {overflow: 'hidden'}]}><View style={{position: 'absolute', left: 0, top: 0, bottom: 0, width: px(6), backgroundColor: c}} />{state === 'rereading' ? <View style={{position: 'absolute', right: 0, top: 0, bottom: 0, width: px(3), backgroundColor: c}} /> : null}</View>;
  if (state === 'hold') return <View style={[base, {borderRadius: px(3)}]} />;
  if (state === 'dropped') return <View style={[base, {alignItems: 'center', justifyContent: 'center'}]}><View style={{width: px(14), height: 2, backgroundColor: c, transform: [{rotate: '45deg'}]}} /></View>;
  if (state.startsWith('c:')) return <View style={[base, {alignItems: 'center', justifyContent: 'center'}]}><View style={{width: px(6), height: px(6), borderRadius: px(3), backgroundColor: c}} /></View>;
  return <View style={base} />;
}

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
};

// ---------- book page: two columns, paged with arrows (or scrolling) ----------
type Item = {h: number; lab?: boolean; brk?: boolean; group?: string; text?: string; endPara?: boolean; node?: React.ReactNode; sec?: string; vol?: boolean; hl?: boolean};

/** greedy word wrap by character count (a cautious guess of what fits) */
function wrapWords(text: string, perLine: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (cur && (cur + ' ' + w).length > perLine) {
      out.push(cur);
      cur = w;
    } else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) out.push(cur);
  return out;
}
const pillW = (t: string) => t.length * px(14) * 0.55 + px(25); // small pill incl. margin
const pillTinyW = (t: string) => t.length * px(13) * 0.56 + px(24); // tiny pill incl. margin
function pillLines(list: string[], width: number, wOf: (t: string) => number = pillW): string[][] {
  // first fit: a short pill can slot into a gap on an earlier line
  const lines: {pills: string[]; used: number}[] = [];
  for (const t of list) {
    const w = wOf(t);
    const line = lines.find(l => l.used + w <= width);
    if (line) {
      line.pills.push(t);
      line.used += w;
    } else lines.push({pills: [t], used: w});
  }
  return lines.map(l => l.pills);
}
function pack(items: Item[], cap: number): Item[][] {
  const pages: Item[][] = [[]];
  let used = 0;
  for (const it of items) {
    const cur = pages[pages.length - 1];
    if (cur.length && (it.brk || used + it.h > cap)) {
      // a heading never ends a page on its own: it moves over with what it heads
      const carry = !it.brk && cur.length > 1 && cur[cur.length - 1].lab ? [cur.pop()!] : [];
      pages.push(carry);
      used = carry.reduce((a, x) => a + x.h, 0);
    }
    if (it.brk && !it.node) continue;
    if (!pages[pages.length - 1].length && !it.node && !it.text) continue; // no spacer at the top of a page
    pages[pages.length - 1].push(it);
    used += it.h;
  }
  return pages;
}
function renderItems(items: Item[]): React.ReactNode[] {
  // a run of marked items (what differs, in a Calibre preview) sits in one dashed, shaded box
  if (items.some(it => it.hl)) {
    const out: React.ReactNode[] = [];
    let i = 0;
    while (i < items.length) {
      const on = !!items[i].hl;
      let j = i;
      while (j < items.length && !!items[j].hl === on) j++;
      const run = items.slice(i, j).map(it => ({...it, hl: undefined}));
      out.push(on ? <View key={'hl' + i} style={st.diffBox}>{renderItems(run)}</View> : <React.Fragment key={'r' + i}>{renderItems(run)}</React.Fragment>);
      i = j;
    }
    return out;
  }
  const out: React.ReactNode[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.group) {
      const lines = [it.text];
      let last = it.endPara;
      while (i + 1 < items.length && items[i + 1].group === it.group) {
        i++;
        lines.push(items[i].text);
        last = items[i].endPara;
      }
      out.push(<Text key={i} style={[st.bodyText, last && {marginBottom: px(10)}]}>{lines.join(' ')}</Text>);
    } else if (it.node) out.push(<View key={i} style={{height: it.h, overflow: 'hidden'}}>{it.node}</View>);
    else out.push(<View key={i} style={{height: it.h}} />);
  }
  return out;
}
function Arrows({page, pages, onPage, name}: {page: number; pages: number; onPage: (p: number) => void; name?: string}) {
  return (
    <View style={st.gPager}>
      <IconBtn name="back" label="Previous" disabled={page <= 0} onPress={() => onPage(page - 1)} />
      <View style={{alignItems: 'center', flex: 1}}>
        {name ? <Text style={st.pagerName} numberOfLines={1}>{name}</Text> : null}
        <Text style={st.small}>{`${page + 1} / ${pages}`}</Text>
      </View>
      <IconBtn name="forward" label="Next" disabled={page >= pages - 1} onPress={() => onPage(page + 1)} />
    </View>
  );
}

// ---------- chapters (from each EPUB's contents) and where you are in the whole book ----------
const TOCS: {[file: string]: Chapter[]} = {}; // read once per file while PurrinkShelf is open
const SIZES: {[file: string]: number[]} = {}; // how much text each file inside the EPUB holds, in reading order
const FRONT = /^(n\/a|cover|cover page|front ?cover|title|title ?page|information|info|book info(rmation)?|novel info(rmation)?|about (this|the) (book|novel)|copyright|copyright page|contents|table of contents|toc|navigation|nav|front ?matter|dedication|epigraph|credits|colophon|imprint|preface|summary|synopsis|description|tags|metadata|translator'?s? notes?)$/i;
const FIRSTS: {[file: string]: string} = {};
async function loadContents(file: string): Promise<Chapter[]> {
  if (TOCS[file]) return TOCS[file];
  const r = /\.epub$/i.test(file) ? await epubContents(file) : null;
  // the pages before the story (cover, information, contents, a title page named like the book) are left out of the chapter list
  const base = squash((file.split('/').pop() || '').replace(/\.[^.]+$/, ''));
  TOCS[file] = (r?.toc || []).filter(c => !FRONT.test(c.t.trim()) && !(chNum(c.t) === undefined && squash(c.t).length >= 4 && base.startsWith(squash(c.t))));
  if (r?.sizes?.length) SIZES[file] = r.sizes;
  if (r?.first) FIRSTS[file] = r.first;
  return TOCS[file];
}
/** the chapters of every file of a book, filled in as they are read */
function useChapters(files: string[]): {[file: string]: Chapter[]} {
  const [got, setGot] = useState<{[file: string]: Chapter[]}>(() => {
    const o: {[file: string]: Chapter[]} = {};
    files.forEach(f => { if (TOCS[f]) o[f] = TOCS[f]; });
    return o;
  });
  useEffect(() => {
    let live = true;
    (async () => {
      for (const f of files) {
        if (got[f]) continue;
        const toc = await loadContents(f);
        if (!live) return;
        setGot(g => ({...g, [f]: toc}));
      }
    })();
    return () => { live = false; };
  }, [files.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  return got;
}
/** "Chapter 158: Two Exorcists" -> 158 */
const chNum = (t: string): number | undefined => {
  const m = t.match(/(?:chapter|chap\.?|ch\.?|episode|ep\.?|第)\s*(\d+)/i) || t.match(/^\s*(\d+)(?:\s*[.:)\-–—]|\s|$)/);
  return m ? Number(m[1]) : undefined;
};
/** a chapter's name without its number: "Chapter 158: Two Exorcists" -> "Two Exorcists" */
const chName = (t: string) => t.replace(/^\s*(?:chapter|chap\.?|ch\.?|episode|ep\.?)\s*\d+\s*[.:\-–—]?\s*/i, '').replace(/^\s*第\s*\d+\s*[章话話回节節]\s*/, '').replace(/^\s*\d+\s*[.:)\-–—]\s*/, '').trim();
const chLabel = (c: Chapter) => {
  const n = chNum(c.t);
  const name = chName(c.t);
  return n !== undefined ? `Ch ${n}${name && name !== c.t ? ` · ${name}` : ''}` : c.t;
};
const chShort = (c: Chapter) => {
  const n = chNum(c.t);
  return n !== undefined ? `Ch ${n}` : c.t.length > 22 ? c.t.slice(0, 21) + '…' : c.t;
};
/** the chapter a place in the file (0..1) falls in */
const chapterAt = (toc: Chapter[], frac: number) => {
  let i = -1;
  for (let k = 0; k < toc.length; k++) if (toc[k].f <= frac + 1e-6) i = k;
  return Math.max(0, i);
};
const volName = (b: Book, file: string) => {
  const v = b.vols.find(x => x.path === file);
  return v ? `${v.kind || 'Vol'} ${v.n}` : '';
};
type Where = {file: string; vol: string; page?: number; pages?: number; frac: number; ch?: Chapter; chText?: string};
/** where you are in the whole book: the last file you opened, its page, and the chapter on that page */
function whereAmI(b: Book, m: Meta, tocs: {[file: string]: Chapter[]}): Where | null {
  const file = m.progress?.last && b.files.includes(m.progress.last) ? m.progress.last : undefined;
  if (!file) return null;
  const n = b.files.length;
  const vi = b.files.indexOf(file);
  const p = m.pos?.[file];
  const inFile = m.done?.[file] ? 1 : p ? Math.min(1, (p.page + 1) / p.pages) : 0;
  const toc = tocs[file];
  const ch = toc?.length && p ? toc[chapterAt(toc, p.page / p.pages)] : undefined;
  // "Ch 158 of 480": the chapter numbers when the files have them, else counted through the files
  let chText: string | undefined;
  if (ch) {
    const known = b.files.every(f => tocs[f]);
    const num = chNum(ch.t);
    const lastToc = tocs[b.files[n - 1]];
    const lastNum = lastToc?.length ? chNum(lastToc[lastToc.length - 1].t) : undefined;
    if (num !== undefined && known && lastNum) chText = `Ch ${num} of ${lastNum.toLocaleString()}`;
    else if (known) {
      const before = b.files.slice(0, vi).reduce((a, f) => a + (tocs[f]?.length || 0), 0);
      const total = b.files.reduce((a, f) => a + (tocs[f]?.length || 0), 0);
      chText = `Chapter ${(before + toc!.indexOf(ch) + 1).toLocaleString()} of ${total.toLocaleString()}`;
    } else chText = chShort(ch);
  }
  return {file, vol: n > 1 ? volName(b, file) : '', page: p?.page, pages: p?.pages, frac: (vi + inFile) / n, ch, chText};
}
/**
 * The page a chapter should start on, for a page count: the reader starts every file inside the EPUB on a new page,
 * so the pages are worked out file by file (the text per page is found from the page count), not as a share of the whole text.
 */
function pageGuess(file: string, c: Chapter, pages: number): number {
  const sz = SIZES[file];
  if (!sz?.length || c.s === undefined || c.s >= sz.length) return Math.min(pages - 1, Math.round(c.f * pages));
  const count = (cpp: number) => sz.reduce((a, n) => a + Math.max(1, Math.ceil(n / cpp)), 0);
  if (count(1e9) > pages) return Math.min(pages - 1, Math.round(c.f * pages));
  let lo = 20, hi = 1e7;
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (count(mid) > pages) lo = mid;
    else hi = mid;
  }
  let p = 0;
  for (let j = 0; j < c.s; j++) p += Math.max(1, Math.ceil(sz[j] / hi));
  p += Math.floor((c.o || 0) / hi);
  return Math.max(0, Math.min(pages - 1, p));
}
/** the words of a chapter title as they would appear on its page: lowercase letters and digits only */
const squash = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/**
 * Find the page a chapter starts on in the document PurrinkShelf is open over: start at the page worked out from
 * where the chapter sits in the text, and look at the pages around it for the chapter's title near the top.
 */
/** the ways a chapter's heading can be written on its page: "Chapter 12", "Ch 12", "第12章", its full title, its name */
function chapterKeys(c: Chapter): string[] {
  const n = chNum(c.t);
  const name = squash(chName(c.t));
  return [squash(c.t), ...(n !== undefined ? [`chapter${n}`, `chap${n}`, `ch${n}`, `第${n}章`, `episode${n}`, `ep${n}`] : []), ...(name.length >= 6 ? [name] : [])].filter(k => k.length >= 3);
}
/**
 * Does this page show the chapter's heading? A heading is a line of its own near the top, or sits in the first
 * few hundred letters. "chapter12" never matches "chapter120": the next character can't be a digit.
 */
function showsChapter(text: string, keys: string[]): boolean {
  const hit = (t: string, k: string, start: boolean) => {
    const i = t.indexOf(k);
    return i >= 0 && (!start || i === 0) && !(/\d$/.test(k) && /\d/.test(t.charAt(i + k.length)));
  };
  const lines = text.split(/[\r\n]+/).map(squash).filter(Boolean).slice(0, 15);
  const top = squash(text).slice(0, 600);
  return keys.some(k => lines.some(l => hit(l, k, true)) || hit(top, k, false));
}
async function findChapterPage(c: Chapter, pages: number, guess: number, read: (p: number) => Promise<string>, maxReads = 1e9): Promise<number> {
  let reads = 0;
  const keys = chapterKeys(c);
  if (!keys.length) return -1;
  const reach = Math.max(4, Math.ceil(pages * 0.04));
  for (let d = 0; d <= reach; d++) {
    for (const p of d ? [guess + d, guess - d] : [guess]) {
      if (p < 0 || p >= pages) continue;
      if (reads++ >= maxReads) return -1;
      if (showsChapter(await read(p), keys)) {
        // a page header can repeat the chapter's title on every page: go back to the first page that has it
        let q = p;
        for (let back = 0; back < 40 && q > 0; back++) {
          if (!showsChapter(await read(q - 1), keys)) break;
          q--;
        }
        return q;
      }
    }
  }
  return -1;
}
/** page numbers between the arrows: 1 … 15 16 17 … 121 (the dots open a number pad) */
function PageStrip({page, pages, onPage, onDots, room}: {page: number; pages: number; onPage: (p: number) => void; onDots: () => void; room: number}) {
  const box = px(40);
  const fit = Math.max(3, Math.floor((room - 2 * px(50)) / (box + px(4))));
  let items: (number | 'dots')[] = [];
  if (pages <= fit) items = Array.from({length: pages}, (_, i) => i);
  else {
    const mid = Math.max(1, fit - 4); // around the page you are on
    let a = Math.max(1, page - Math.floor((mid - 1) / 2));
    let z = Math.min(pages - 2, a + mid - 1);
    a = Math.max(1, z - mid + 1);
    items = [0, a > 1 ? 'dots' : 1, ...Array.from({length: z - a + 1}, (_, i) => a + i).filter(x => x !== 1 || a <= 1), z < pages - 2 ? 'dots' : pages - 2, pages - 1];
    items = items.filter((x, i) => i === 0 || x !== items[i - 1]);
  }
  return (
    <View style={[st.gPager, {justifyContent: 'space-between'}]}>
      <IconBtn name="back" label="Previous" disabled={page <= 0} onPress={() => onPage(page - 1)} />
      <View style={{flexDirection: 'row', alignItems: 'center'}}>
        {items.map((x, i) =>
          x === 'dots' ? (
            <Pressable key={'d' + i} onPress={onDots} style={[st.pageBox, {borderStyle: 'dashed', minWidth: px(30)}]} accessibilityLabel="Go to a chapter or page">
              <Text style={st.pageBoxText}>…</Text>
            </Pressable>
          ) : (
            <Pressable key={x} onPress={() => onPage(x)} style={[st.pageBox, x === page && st.btnDark]} accessibilityLabel={`Page ${x + 1}`}>
              <Text style={[st.pageBoxText, x === page && {color: '#ffffff'}]}>{String(x + 1)}</Text>
            </Pressable>
          ),
        )}
      </View>
      <IconBtn name="forward" label="Next" disabled={page >= pages - 1} onPress={() => onPage(page + 1)} />
    </View>
  );
}
/** a number pad: jump to a chapter or a page of the list */
function GoToPad({max, chapters, onGo, onClose}: {max: {ch: number; page: number}; chapters: boolean; onGo: (kind: 'ch' | 'page', n: number) => void; onClose: () => void}) {
  const [kind, setKind] = useState<'ch' | 'page'>(chapters ? 'ch' : 'page');
  const [v, setV] = useState('');
  const top = kind === 'ch' ? max.ch : max.page;
  const key = (d: string) => (
    <Pressable key={d} onPress={() => setV(x => (x + d).replace(/^0+/, '').slice(0, 5))} style={st.padKey} accessibilityLabel={d}>
      <Text style={st.padKeyText}>{d}</Text>
    </Pressable>
  );
  return (
    <View style={st.inPanel}>
      <View style={{flexDirection: 'row', alignItems: 'center', marginBottom: px(10)}}>
        <Text style={[st.rowTitle, {flex: 1}]}>Go to</Text>
        <IconBtn name="close" label="Close" onPress={onClose} size={px(42)} />
      </View>
      {chapters ? (
        <Seg options={[{label: 'Chapter', on: kind === 'ch', onPress: () => { setKind('ch'); setV(''); }}, {label: 'Page', on: kind === 'page', onPress: () => { setKind('page'); setV(''); }}]} />
      ) : null}
      <View style={st.padShow}>
        <Text style={st.padNum}>{v || ' '}</Text>
        <Text style={[st.small, {marginLeft: px(8)}]}>{`of ${top.toLocaleString()}`}</Text>
      </View>
      <View style={st.padRow}>{['1', '2', '3', '4', '5'].map(key)}</View>
      <View style={st.padRow}>{['6', '7', '8', '9', '0'].map(key)}</View>
      <View style={[st.padRow, {marginBottom: 0}]}>
        <Btn label="Delete" onPress={() => setV(x => x.slice(0, -1))} style={{flex: 1}} />
        <Btn dark label="Go" onPress={() => { const n = Number(v); if (n >= 1 && n <= top) onGo(kind, n); }} style={{flex: 2, marginLeft: px(8)}} />
      </View>
    </View>
  );
}

/** the Chapters side of a book page: one volume (or all), bookmarks with notes, page numbers, and a number pad */
function ChaptersPane({b, m, tocs, where, width, height, startAt, onOpen, onMarks}: {
  b: Book; m: Meta; tocs: {[file: string]: Chapter[]}; where: Where | null; width: number; height: number; startAt: 'here' | 'start';
  onOpen: (file: string, f: number, i: number) => void; onMarks: (marks: ChapterMark[]) => void;
}) {
  const files = b.files.filter(f => /\.epub$/i.test(f));
  const multi = files.length > 1;
  const [sel, setSel] = useState<string>(() => (startAt === 'here' && where && files.includes(where.file) ? where.file : files[0]));
  const [panel, setPanel] = useState<null | 'vols' | 'pad' | {file: string; ch: number}>(null);
  const [draft, setDraft] = useState('');
  const marks = m.marks || [];
  const markOf = (file: string, ch: number) => marks.find(x => x.file === file && x.ch === ch);
  const here = where?.ch && where.file ? {file: where.file, i: tocs[where.file]?.indexOf(where.ch) ?? -1} : null;
  const fileIdx = (f: string) => b.files.indexOf(f);
  const isRead = (file: string, i: number) => {
    if (m.done?.[file]) return true;
    if (!here) return false;
    if (fileIdx(file) < fileIdx(here.file)) return true;
    return file === here.file && i < here.i;
  };
  // a chapter split over two volumes: the last one of a volume has the same number as the first of the next
  const carries = (file: string) => {
    const k = files.indexOf(file);
    const a = tocs[file], z = tocs[files[k + 1]];
    if (!a?.length || !z?.length) return false;
    const n = chNum(a[a.length - 1].t);
    return n !== undefined && n === chNum(z[0].t);
  };
  type R = {h: number; key: string; node: React.ReactNode; file?: string; i?: number};
  const rows: R[] = [];
  const chRow = (file: string, i: number, c: Chapter, label?: string) => {
    const mk = markOf(file, i);
    const isHere = here && here.file === file && here.i === i;
    const toc = tocs[file] || [];
    const k = files.indexOf(file);
    const side = i === toc.length - 1 && carries(file) ? `continues in ${volName(b, files[k + 1])}` : i === 0 && k > 0 && carries(files[k - 1]) ? `from ${volName(b, files[k - 1])}` : isRead(file, i) ? 'read' : '';
    rows.push({h: px(52), key: `${file}#${i}`, file, i, node: (
      <Pressable onPress={() => onOpen(file, c.f, i)} style={[st.chRow, isRead(file, i) && st.chRowRead, isHere && st.chRowHere, c.d > 0 && {marginLeft: px(14) * Math.min(2, c.d)}]} accessibilityLabel={`Open ${c.t}`}>
        <Text style={[st.chText, isHere && {fontWeight: 'bold'}]} numberOfLines={1}>{label || chLabel(c)}</Text>
        {isHere ? <View style={st.chHere}><Text style={{color: '#ffffff', fontSize: px(13), fontWeight: 'bold'}}>{"You're here"}</Text></View> : side ? <Text style={st.chSide} numberOfLines={1}>{side}</Text> : null}
        <IconBtn bare name={mk ? 'bookmark-on' : 'bookmark'} label={mk ? 'Bookmark and note' : 'Bookmark this chapter'} iconSize={px(24)} size={px(40)} onPress={() => {
          if (mk) { setDraft(mk.note || ''); setPanel({file, ch: i}); }
          else onMarks([...marks, {id: Date.now().toString(36), file, ch: i, t: c.t, at: Date.now()}]);
        }} />
      </Pressable>
    )});
    if (mk && (mk.note || sel === 'marks')) {
      rows.push({h: px(40), key: `${file}#${i}n`, node: (
        <Pressable onPress={() => { setDraft(mk.note || ''); setPanel({file, ch: i}); }} style={[st.chNote, {height: px(34)}]} accessibilityLabel="Change the note">
          <Text style={[st.small, {color: mk.note ? BLACK : '#555555'}]} numberOfLines={1}>{mk.note || '+ Add a note'}</Text>
        </Pressable>
      )});
    }
  };
  if (sel === 'marks') {
    const list = [...marks].sort((x, y) => fileIdx(x.file) - fileIdx(y.file) || x.ch - y.ch);
    list.forEach(x => {
      const c = tocs[x.file]?.[x.ch] || {t: x.t, d: 0, f: 0};
      chRow(x.file, x.ch, c, `${multi ? volName(b, x.file) + ' · ' : ''}${chLabel({...c, d: 0})}`);
    });
  } else {
    (sel === 'all' ? files : [sel]).forEach(f => {
      const toc = tocs[f];
      if (sel === 'all' && multi) {
        const nums = (toc || []).map(c => chNum(c.t)).filter(n => n !== undefined) as number[];
        rows.push({h: px(40), key: f + '#v', node: (
          <View style={st.volDiv}>
            <Text style={[st.rowTitle, {fontSize: px(16)}]}>{`${volName(b, f)}${nums.length ? ` · Ch ${nums[0]}–${nums[nums.length - 1]}` : ''}`}</Text>
            <View style={{flex: 1, height: 2, backgroundColor: BLACK, marginLeft: px(10)}} />
          </View>
        )});
      }
      if (!toc) rows.push({h: px(40), key: f + '#l', node: <Text style={st.small}>Reading the contents…</Text>});
      else if (!toc.length) rows.push({h: px(52), key: f + '#e', node: <Text style={st.small}>{"This file has no list of chapters inside it."}</Text>});
      else toc.forEach((c, i) => chRow(f, i, c));
    });
  }
  const headH = px(56);
  const cap = height - headH - px(60);
  const pages: R[][] = [[]];
  let used = 0;
  for (const r of rows) {
    if (used + r.h > cap && pages[pages.length - 1].length) { pages.push([]); used = 0; }
    pages[pages.length - 1].push(r);
    used += r.h;
  }
  const pageOf = (file: string, i: number) => Math.max(0, pages.findIndex(pg => pg.some(r => r.file === file && r.i === i)));
  const [pg, setPg] = useState(() => (here && sel === here.file ? pageOf(here.file, here.i) : 0));
  // "open where I am": until you move around yourself, the list follows your chapter (the contents can finish reading after the list opens)
  const auto = useRef(startAt === 'here');
  const hereKey = here ? `${here.file}#${here.i}` : '';
  useEffect(() => {
    if (!auto.current || !here || here.i < 0) return;
    if (sel !== here.file && files.includes(here.file)) { setSel(here.file); return; }
    const t = pageOf(here.file, here.i);
    if (sel === here.file && t !== pg) setPg(t);
  }, [hereKey, sel, pages.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [flash, setFlash] = useState<string | null>(null);
  const p = Math.min(pg, pages.length - 1);
  // the highest chapter number in the book (or the count, when they aren't numbered)
  const allToc = files.flatMap(f => (tocs[f] || []).map((c, i) => ({f, i, c})));
  const lastNum = allToc.reduce((a, x) => Math.max(a, chNum(x.c.t) || 0), 0);
  const goCh = (n: number) => {
    let hit = lastNum ? allToc.find(x => chNum(x.c.t) === n) : allToc[n - 1];
    if (!hit) return;
    const showIn = sel === 'all' || sel === hit.f ? sel : hit.f;
    auto.current = false;
    setSel(showIn);
    setPanel(null);
    setFlash(`${hit.f}#${hit.i}`);
    // the page is worked out again once the list for that volume is laid out
    setTimeout(() => setPg(-1 - allToc.indexOf(hit!)), 0);
  };
  // a jump waits for its volume's rows: find the page that holds that chapter
  useEffect(() => {
    if (pg >= 0) return;
    const x = allToc[-1 - pg];
    if (x) setPg(pageOf(x.f, x.i));
  });
  const volLabel = sel === 'all' ? 'All volumes' : sel === 'marks' ? 'Bookmarks' : volName(b, sel);
  const editing = panel && typeof panel === 'object' ? markOf(panel.file, panel.ch) : undefined;
  return (
    <View style={{flex: 1}}>
      <View style={{height: headH, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end'}}>
        {sel === 'marks' ? <Text style={[st.small, {flex: 1}]} numberOfLines={2}>{'Only bookmarked chapters. Tap one to open near it, or the note to change it.'}</Text> : <View style={{flex: 1}} />}
        <View style={{paddingTop: px(6), paddingRight: px(6)}}>
          <IconBtn name={sel === 'marks' ? 'bookmark-on' : 'bookmark'} dark={sel === 'marks'} label={sel === 'marks' ? 'Show all chapters' : 'Show only bookmarked chapters'} onPress={() => { auto.current = false; setSel(sel === 'marks' ? (where?.file && files.includes(where.file) ? where.file : files[0]) : 'marks'); setPg(0); }} />
          {marks.length ? <View style={st.bubble} pointerEvents="none"><Text style={st.bubbleText}>{String(marks.length)}</Text></View> : null}
        </View>
        {multi && sel !== 'marks' ? (
          <Pressable onPress={() => setPanel('vols')} style={[st.rTab, {marginLeft: px(10), marginRight: 0, flexDirection: 'row'}]} accessibilityLabel="Choose a volume">
            <Text style={st.rTabText}>{volLabel}</Text>
            <Icon name="down" size={px(20)} />
          </Pressable>
        ) : null}
      </View>
      <View style={{flex: 1, overflow: 'hidden'}}>
        {(pages[p] || []).map(r => (
          <View key={r.key} style={{height: r.h, paddingBottom: px(6)}}>
            {flash === r.key ? <View style={{flex: 1, borderWidth: 3, borderStyle: 'dashed', borderColor: BLACK, borderRadius: px(12)}}>{r.node}</View> : r.node}
          </View>
        ))}
        {sel === 'marks' && !marks.length ? <Text style={[st.small, {marginTop: px(10)}]}>{'No bookmarks yet. Tap the bookmark on a chapter to keep it here, with a note on why.'}</Text> : null}
      </View>
      <PageStrip page={p} pages={pages.length} onPage={n => { auto.current = false; setPg(n); setFlash(null); }} onDots={() => setPanel('pad')} room={width} />
      {panel === 'vols' ? (
        <View style={st.inPanel}>
          <View style={{flexDirection: 'row', alignItems: 'center', marginBottom: px(8)}}>
            <Text style={[st.rowTitle, {flex: 1}]}>Show chapters of</Text>
            <IconBtn name="close" label="Close" onPress={() => setPanel(null)} size={px(42)} />
          </View>
          <View style={{flexDirection: 'row', flexWrap: 'wrap'}}>
            {['all', ...files].map(f => (
              <Pressable key={f} onPress={() => { auto.current = false; setSel(f); setPanel(null); setPg(f !== 'all' && here?.file === f ? pageOf(f, here.i) : 0); setFlash(null); }} style={[st.rTab, {marginBottom: px(8)}, sel === f && st.btnDark, !!m.done?.[f] && sel !== f && st.chRowRead]}>
                <Text style={[st.rTabText, sel === f && {color: '#ffffff'}]}>{f === 'all' ? 'All volumes' : volName(b, f)}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      {panel === 'pad' ? (
        <GoToPad chapters={allToc.length > 0} max={{ch: lastNum || allToc.length, page: pages.length}} onClose={() => setPanel(null)} onGo={(k, n) => { auto.current = false; if (k === 'page') { setPg(n - 1); setPanel(null); setFlash(null); } else goCh(n); }} />
      ) : null}
      {editing && typeof panel === 'object' && panel ? (
        <View style={st.inPanel}>
          <View style={{flexDirection: 'row', alignItems: 'center', marginBottom: px(8)}}>
            <Text style={[st.rowTitle, {flex: 1}]} numberOfLines={1}>{`Note for ${chShort(tocs[editing.file]?.[editing.ch] || {t: editing.t, d: 0, f: 0})}`}</Text>
            <IconBtn name="close" label="Close" onPress={() => setPanel(null)} size={px(42)} />
          </View>
          <TextInput value={draft} onChangeText={setDraft} multiline placeholder="Why you want to come back to it" style={[st.input, {height: px(110), textAlignVertical: 'top'}]} />
          <View style={{flexDirection: 'row', marginTop: px(10)}}>
            <Btn label="Remove bookmark" onPress={() => { onMarks(marks.filter(x => x !== editing)); setPanel(null); }} />
            <View style={{flex: 1}} />
            <Btn dark label="Save" onPress={() => { onMarks(marks.map(x => (x === editing ? {...x, note: draft.trim() || undefined} : x))); setPanel(null); }} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

function BookPage(props: {
  book: Book;
  meta: Meta;
  title: string;
  cats: string[];
  cover: string | null;
  paging: Settings['paging'];
  volGrid: boolean;
  setVolGrid: (g: boolean) => void;
  onRead: (path: string) => void;
  onEdit: () => void;
  onBack: () => void;
  onFilter: (k: FilterKind, v: string) => void;
  marked: boolean;
  onMark: () => void;
  onNotes: (notes: Note[]) => void;
  onPaste: (what: 'cover' | 'details' | 'both' | 'copy') => void;
  onFav: () => void;
  onReading: (s: ReadState | null) => void;
  collections: {c: Coll; on: boolean}[];
  onCollection: (c: Coll, on: boolean) => void;
  onNewCollection: () => void;
  onReload: () => void;
  reloading: boolean;
  author?: string;
  showLength?: boolean;
  showWarnings?: boolean;
  dup: {others: {title: string; where: string; onOpen: () => void}[]; ignored: boolean; onIgnore: () => void; onFiles: () => void} | null;
  onReadAt?: (file: string, f: number, i: number) => void; // open a chapter: its place in the file (0..1) and its number in the contents
  onMarks?: (marks: ChapterMark[]) => void;
  first?: 'about' | 'chapters' | 'started';
  chaptersAt?: 'here' | 'start';
  nextUp?: {from: string; to: string} | null; // you just finished a volume: start the next one?
  onNextLater?: () => void;
  preview?: boolean; // a small look at the page (nothing can be tapped)
  onCalibre?: () => void; // the Calibre versions of this book
  onNewState?: (label: string) => ReadState; // add your own reading status
  onHideState?: (id: ReadState) => void; // take one of yours off the list (books that have it keep it)
  diff?: CalField; // a Calibre preview: mark this field
}) {
  const {book: b, meta: m, title, cats, cover, paging, volGrid, setVolGrid, onRead, onEdit, onBack, onFilter, marked, onMark, onNotes, onPaste, onFav, onReading, collections, onCollection, onNewCollection, onReload, reloading, author, dup, showLength, showWarnings, nextUp} = props;
  const epubs = b.missing || b.ext === 'paper' ? [] : b.files.filter(f => /\.epub$/i.test(f));
  const tocs = useChapters(epubs);
  const where = whereAmI(b, m, tocs);
  const hasCh = epubs.length > 0 && !epubs.every(f => tocs[f] && !tocs[f].length);
  const started = !!m.progress?.last && m.reading?.state !== 'completed';
  const [descLines, setDescLines] = useState<{key: string; lines: string[][]} | null>(null);
  const measureRef = useRef<{[k: string]: string[]}>({});
  const [rTab, setRTab] = useState<'about' | 'ch'>((props.first === 'chapters' || (props.first === 'started' && started)) && epubs.length ? 'ch' : 'about');
  const [statusOpen, setStatusOpen] = useState(false);
  const [histOpen, setHistOpen] = useState(false);
  const [newState, setNewState] = useState<string | null>(null); // typing a new status
  const [colOpen, setColOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [lp, setLp] = useState(0);
  const [rp, setRp] = useState(0);
  const [lCap, setLCap] = useState(0); // measured room for the left column's items
  const [rCap, setRCap] = useState(0);
  const fit = (set: (n: number) => void, cur: number) => (e: any) => { const h = Math.floor(e.nativeEvent.layout.height); if (Math.abs(h - cur) > 2) set(h); };
  const scroll = paging === 'scroll';

  const LW = Math.round(CARD_W * 0.37);
  const RW = CARD_W - LW;
  const lIn = LW - px(28);
  const rIn = RW - px(32);
  const statusW = px(190);
  // the whole title always shows: long titles get a step smaller, and the title area grows (up to 4 lines)
  const tFont = title.length <= 34 ? px(26) : title.length <= 64 ? px(22) : px(19);
  const tLine = Math.round(tFont * 1.3);
  const titleLines = Math.min(4, wrapWords(title, Math.floor((CARD_W - px(32) - statusW - px(12)) / (tFont * 0.56))).length);
  const authorLines = author ? Math.min(2, wrapWords(author, Math.floor((CARD_W - px(32) - statusW - px(12)) / (px(15) * 0.56))).length) : 0;
  const titleH = px(14) + titleLines * tLine + authorLines * px(20) + px(10);
  const colH = CARD_H - px(64) - titleH;
  const pagerH = px(56);

  // ----- left: cover, then Genre, Language, Status (arrows turn to Tags, then Details), then the button -----
  const coverW = Math.min(lIn, px(190));
  const coverH = Math.round(coverW * 1.5);
  const startH = px(48) + px(10);
  const left: Item[] = [];
  let sec = 'Overview';
  let hl = false; // marks what differs, in a Calibre preview
  const label = (t: string) => ({h: px(32), sec, hl, lab: true, node: <Text style={st.infoLabel}>{t}</Text>});
  const maxPill = Math.floor((lIn - px(30)) / (px(13) * 0.58)); // a longer name is shortened (the filter still uses all of it)
  const pills = (list: string[], k: FilterKind) =>
    pillLines(list.map(t => t), lIn - px(4), pillTinyW).map((line, i) => ({
      h: px(31) + (i === 0 ? px(4) : 0), // a 25-high pill with room above and below, so no line touches the next
      sec,
      hl,
      node: <View style={{flexDirection: 'row', paddingTop: i === 0 ? px(6) : px(2), paddingLeft: px(2)}}>{line.map(t => <Pill tiny key={t} label={t.length > maxPill ? t.slice(0, maxPill - 1).trim() + '…' : t} onPress={() => onFilter(k, t)} />)}</View>,
    }));
  const field = (name: string, value: string | undefined, onPress?: () => void) => {
    const v = value || 'Not set';
    const lines = wrapWords(v, Math.floor(lIn / (px(17) * 0.56))).length;
    // the name and its value stay together (never split across two pages)
    left.push({
      h: px(32) + lines * px(24) + px(8),
      sec,
      hl,
      node: (
        <View>
          <Text style={st.infoLabel}>{name}</Text>
          <Text onPress={onPress} style={[st.infoValue, !value && {color: '#777777'}, onPress && {textDecorationLine: 'underline'}]}>
            {v}
          </Text>
        </View>
      ),
    });
  };
  hl = props.diff === 'genres';
  left.push(label('Genre'));
  if (m.genres?.length) left.push(...pills(m.genres, 'g'));
  else left.push({h: px(28), sec, hl, node: <Text style={st.small}>None yet</Text>});
  hl = false;
  left.push({h: px(6), sec});
  hl = props.diff === 'series';
  if (props.diff === 'series' && !m.seriesName) field('Series', '');
  if (m.seriesName) field('Series', `${m.seriesName}${m.seriesNo ? `  #${String(m.seriesNo).replace(/\.0+$/, '')}` : ''}`);
  hl = false;
  if (m.paper) field('Format', 'Paper book');
  hl = props.diff === 'language';
  field('Language', m.language);
  hl = false;
  field('Status', m.status);
  if (showLength && m.length) field('Length', `About ${hoursText(readMinutes(m))} to read  ·  ${Math.round((m.length.words + m.length.cjk) / 1000)}k ${m.length.cjk > m.length.words ? 'characters' : 'words'}`);
  sec = 'Tags';
  left.push({h: 0, brk: true});
  hl = props.diff === 'tags';
  left.push(label('Tags'));
  const allTagsHere = Array.from(new Set([...(m.tags || []), ...(m.ao3?.tags || [])]));
  if (allTagsHere.length) left.push(...pills(allTagsHere, 't'));
  else left.push({h: px(28), sec, hl, node: <Text style={st.small}>None yet</Text>});
  hl = false;
  if (showWarnings && m.warnings?.length) {
    left.push({h: px(8), sec});
    left.push(label('Content warnings'));
    left.push(...pills(m.warnings, 'w'));
  }
  if (m.ao3) {
    const o = m.ao3;
    sec = 'AO3';
    left.push({h: 0, brk: true});
    if (o.rating) field('Rating', o.rating, () => onFilter('R', o.rating!));
    if (o.fandoms.length) { left.push(label(o.fandoms.length > 1 ? 'Fandoms' : 'Fandom')); left.push(...pills(o.fandoms, 'F')); }
    if (o.ships.length) { left.push(label(o.ships.length > 1 ? 'Ships' : 'Ship')); left.push(...pills(o.ships, 'S')); }
    if (o.characters.length) { left.push(label('Characters')); left.push(...pills(o.characters, 'H')); }
    if (o.warnings.length) { left.push(label('Archive warnings')); left.push(...pills(o.warnings, 'w')); }
    const facts = [o.words ? `${o.words.toLocaleString()} words` : '', o.chapters ? `${o.chapters} chapters` : '', o.complete ? 'Complete' : o.chapters ? 'Work in progress' : ''].filter(Boolean).join(' · ');
    if (facts) field('Length', facts);
    if (o.url) field('Link', o.url.replace(/^https?:\/\/(www\.)?/, ''));
  }
  sec = 'Details';
  left.push({h: 0, brk: true});
  left.push(label('Category'));
  if (cats.length) left.push(...pills(cats, 'c'));
  else left.push({h: px(28), sec, node: <Text style={st.small}>None</Text>});
  left.push({h: px(6), sec});
  field('Completely translated', m.translated);
  if (m.reading) {
    const n = timesRead(m.reading);
    const done = [...m.reading.history].reverse().find(h => h.state === 'completed');
    field('Reading', `${readLabel(m.reading.state)} since ${day(m.reading.at)}` + (done && m.reading.state !== 'completed' ? `. Finished ${day(done.at)}` : '') + (n > 1 ? `. Read ${n} times` : ''));
  }
  if (m.source) field('Got it from', m.source);
  if (m.calibre?.pending && Object.keys(m.calibre.pending).length) field('Calibre', `${Object.keys(m.calibre.pending).length} to choose: tap to compare`, props.onCalibre);
  else if (m.calibre?.decided && Object.keys(m.calibre.decided).length) field('Calibre', 'Your choices: tap to see or change', props.onCalibre);
  if (m.loan) field(m.loan.dir === 'lent' ? 'Lent to' : 'Borrowed from', `${m.loan.who}, since ${day(m.loan.at)}`);
  if (b.vols.length > 1) field('Files', `${b.vols.length} parts${b.series === 'group' ? ' (combined by you)' : b.series ? ' (one folder)' : ''}`);

  // Start the first time; after that, Continue where you were (also when you opened it from Supernote)
  const lastPath = m.progress?.last && b.files.includes(m.progress.last) ? m.progress.last : undefined;
  const lastVol = lastPath ? b.vols.find(v => v.path === lastPath) : undefined;
  const opened = new Set(m.progress?.opened || []);
  // ----- right: description, then volumes -----
  const right: Item[] = [];
  const perLine = Math.floor(rIn / (px(18) * 0.53));
  if (dup && !dup.ignored && dup.others.length) {
    right.push({h: px(150), node: (
      <View style={st.missingNote}>
        <Text style={[st.small, {color: BLACK, fontWeight: 'bold'}]}>{'Possible duplicate: the same book is in this folder twice.'}</Text>
        <Pressable onPress={dup.others[0].onOpen} accessibilityLabel="Show the other copy">
          <Text style={[st.small, {textDecorationLine: 'underline', color: BLACK}]} numberOfLines={1}>{`Other copy: ${dup.others[0].where}`}</Text>
        </Pressable>
        <View style={{flexDirection: 'row', marginTop: px(6)}}>
          <Btn small icon="folder" label="Open files" onPress={dup.onFiles} style={{flex: 1}} />
          <Btn small icon="check" label="Keep both" onPress={dup.onIgnore} style={{flex: 1, marginLeft: px(6)}} />
        </View>
      </View>
    )});
  }
  if (b.missing) {
    right.push({h: px(96), node: (
      <View style={st.missingNote}>
        <Text style={[st.small, {color: BLACK, fontWeight: 'bold'}]}>{"Missing link: the file isn't in the library."}</Text>
        <Text style={st.small} numberOfLines={2}>{'Details are kept and reconnect by themselves when the file is back.'}</Text>
      </View>
    )});
  }
  const dHl = props.diff === 'description';
  right.push({h: px(40), hl: dHl, node: <Text style={st.colHead}>Description</Text>});
  const paras = (m.description || '').split(/\n+/).map(x => x.trim()).filter(Boolean);
  if (!paras.length && CAT) {
    right.push({h: px(200), node: (
      <View style={{height: px(190), paddingLeft: px(26), paddingTop: px(8)}}>
        <View style={st.descFrame}>
          <Text style={[st.small, {textAlign: 'center', marginLeft: px(40)}]}>No description yet.{'\n'}Tap Edit to add one.</Text>
        </View>
        {/* the cat sits on the frame's corner; the white behind it leaves a gap in the line, like a drawing */}
        <RNView pointerEvents="none" style={{position: 'absolute', left: 0, bottom: 0, width: px(96), height: px(98), backgroundColor: '#ffffff', borderTopRightRadius: px(30)}} />
        <CatImg name="sitting" w={px(88)} style={{position: 'absolute', left: px(2), bottom: 0}} />
      </View>
    )});
  } else if (!paras.length) right.push({h: px(36), hl: dHl, node: <Text style={st.small}>No description yet. Tap Edit to add one.</Text>});
  // the description is laid out by the device itself (measured once off-screen), so pages hold exactly what fits
  const descW = rIn - (dHl ? px(14) : 0);
  const descKey = `${descW}|${m.description || ''}`;
  const measured = descLines && descLines.key === descKey ? descLines.lines : null;
  paras.forEach((p, pi) => {
    if (measured?.[pi]) {
      const lines = measured[pi];
      lines.forEach((ln, li) => right.push({h: px(27) + (li === lines.length - 1 ? px(10) : 0), hl: dHl, node: <Text style={st.bodyText} numberOfLines={1}>{ln}</Text>}));
      return;
    }
    const lines = wrapWords(p, perLine - (dHl ? 2 : 0));
    lines.forEach((ln, li) => right.push({h: px(27) + (li === lines.length - 1 ? px(10) : 0), group: 'p' + pi, text: ln, endPara: li === lines.length - 1, hl: dHl}));
  });
  const measureDesc = !scroll && paras.length && !measured ? (
    <RNView pointerEvents="none" style={{position: 'absolute', left: -10000, top: 0, width: descW, opacity: 0}}>
      {paras.map((p, pi) => (
        <Text
          key={descKey + pi}
          style={st.bodyText}
          onTextLayout={e => {
            measureRef.current[descKey + '#' + pi] = e.nativeEvent.lines.map(l => l.text.replace(/\s+$/, ''));
            if (paras.every((_, k) => measureRef.current[descKey + '#' + k])) setDescLines({key: descKey, lines: paras.map((_, k) => measureRef.current[descKey + '#' + k])});
          }}>
          {p}
        </Text>
      ))}
    </RNView>
  ) : null;
  if (b.vols.length) {
    right.push({h: px(10)});
    right.push({
      h: px(56),
      node: (
        <View style={st.volHead}>
          <Text style={st.colHead}>{`${b.vols.length} ${partsWord(b.vols)}`}</Text>
          <View style={{flexDirection: 'row'}}>
            <ViewIcon kind="list" on={!volGrid} onPress={() => setVolGrid(false)} />
            <ViewIcon kind="grid" on={volGrid} onPress={() => setVolGrid(true)} />
          </View>
        </View>
      ),
    });
    const vlabel = (v: Vol) => v.label.replace(/^\(|\)$/g, '');
    if (!volGrid) {
      b.vols.forEach(v =>
        right.push({
          h: vlabel(v) && vlabel(v).length > 22 ? px(70) : px(50),
          vol: true,
          node: (
            <Pressable style={[st.volRow, !!m.done?.[v.path] && st.chRowRead, nextUp?.to === v.path && {borderWidth: 3}]} onPress={() => onRead(v.path)} accessibilityLabel={`Open ${v.kind || 'Vol'} ${v.n}`}>
              <Icon name={m.done?.[v.path] || opened.has(v.path) ? 'check' : 'play'} size={px(22)} />
              <Text style={[st.volRowText, {marginLeft: px(8)}]}>{`${v.kind || 'Vol'} ${v.n}`}</Text>
              <Text style={st.volName} numberOfLines={2}>{vlabel(v)}</Text>
              {m.done?.[v.path] ? <Text style={st.chSide}>{`read ${new Date(m.done[v.path]).toLocaleDateString(undefined, {day: 'numeric', month: 'short'})}`}</Text> : nextUp?.to === v.path ? <Text style={[st.chSide, {color: BLACK, fontWeight: 'bold'}]}>next up</Text> : null}
            </Pressable>
          ),
        }),
      );
    } else {
      const per = 4;
      const cw = Math.floor((rIn - (per - 1) * px(8)) / per);
      for (let i = 0; i < b.vols.length; i += per) {
        right.push({
          h: px(84),
          vol: true,
          node: (
            <View style={{flexDirection: 'row'}}>
              {b.vols.slice(i, i + per).map((v, j) => (
                <Pressable key={v.path} style={[st.volCell, {width: cw, marginLeft: j ? px(8) : 0}, opened.has(v.path) && {borderWidth: 3}, !!m.done?.[v.path] && st.chRowRead]} onPress={() => onRead(v.path)}>
                  {opened.has(v.path) ? <View style={{position: 'absolute', top: px(3), right: px(3)}}><Icon name="check" size={px(16)} /></View> : null}
                  <Text style={st.volCellText}>{`${v.kind || 'Vol'} ${v.n}`}</Text>
                  {vlabel(v) ? <Text style={st.volCellSub} numberOfLines={2}>{vlabel(v)}</Text> : null}
                </Pressable>
              ))}
            </View>
          ),
        });
      }
    }
  }

  const rated = ratingOf(m);
  const starsH = rated ? px(30) : 0; // your rating, under the cover
  const progH = where ? px(80) : 0;
  // pages hold what really fits: the space is measured once laid out (an estimate until then)
  const lPages = scroll ? [left] : pack(left, (lCap || colH - coverH - starsH - px(28) - startH - progH - pagerH - px(4)) - px(2));
  const tabsH = epubs.length ? px(52) : 0;
  const rPages = scroll ? [right] : pack(right, (rCap ? rCap - px(36) : colH - pagerH - px(20) - px(36) - tabsH) - px(2)); // room for a "continued" line
  rPages.forEach((pg, i) => {
    if (i > 0 && pg[0]?.vol) pg.unshift({h: px(36), node: <Text style={[st.colHead, {fontSize: px(18)}]}>Volumes, continued</Text>});
  });
  const lName = (i: number) => {
    const n = lPages[i][0]?.sec || '';
    return n === 'Tags' && i > 0 && lPages[i - 1][0]?.sec === 'Tags' ? 'More tags' : n;
  };
  // a Calibre preview shows the page that holds the difference
  const hlPage = (pgs: Item[][]) => Math.max(0, pgs.findIndex(pg => pg.some(it => it.hl)));
  const lpg = props.diff ? hlPage(lPages) : Math.min(lp, lPages.length - 1);
  const rpg = props.diff ? hlPage(rPages) : Math.min(rp, rPages.length - 1);

  const top = (
    <View style={{width: coverW + px(14), height: coverH + px(10)}}>
      <Pressable onLongPress={() => setPasteOpen(true)} delayLongPress={450} accessibilityLabel="Hold to paste into your note">
        <Cover uri={cover} w={coverW} h={coverH} title={title} />
      </Pressable>
      <PostIt notes={m.notes || []} onPress={() => setNotesOpen(true)} style={{position: 'absolute', right: 0, bottom: 0}} />
    </View>
  );
  const ratingRow = rated ? (
    <Pressable onPress={() => setNotesOpen(true)} style={{flexDirection: 'row', alignItems: 'center', height: starsH}} accessibilityLabel={`Your rating: ${rated} of 5. Open the notes to change it`}>
      <Stars value={rated} size={px(22)} />
      <Text style={[st.small, {marginLeft: px(6)}]}>{String(rated)}</Text>
    </Pressable>
  ) : null;
  const start = b.ext === 'paper' ? (
    // a paper book has nothing to open: the button sets where you are with it instead
    <Pressable style={[st.startBtn, {width: lIn, backgroundColor: '#ffffff', borderWidth: 2, borderColor: BLACK}]} onPress={() => setStatusOpen(true)} accessibilityLabel="Paper book: set your reading status">
      <Icon name="library" size={px(24)} />
      <Text style={[st.startText, {marginLeft: px(8), color: BLACK, fontSize: px(16)}]} numberOfLines={1}>{m.reading ? `Paper · ${readLabel(m.reading.state)}` : 'Paper · Start reading'}</Text>
    </Pressable>
  ) : b.missing ? (
    <View style={[st.startBtn, {width: lIn, backgroundColor: '#ffffff', borderWidth: 2, borderStyle: 'dashed', borderColor: BLACK}]}>
      <Icon name="unlink" size={px(24)} />
      <Text style={[st.startText, {marginLeft: px(8), color: BLACK, fontSize: px(16)}]}>Missing link</Text>
    </View>
  ) : (
    <Pressable style={[st.startBtn, {width: lIn}]} onPress={() => {
      // a first start skips the pages before chapter 1 (cover, information…)
      const first = tocs[b.files[0]]?.[0];
      if (!lastPath && first && (first.p0 || 0) > 0 && props.onReadAt) props.onReadAt(b.files[0], first.f, 0);
      else onRead(lastPath || b.files[0]);
    }} accessibilityLabel={lastPath ? 'Continue' : 'Start'}>
      <Icon name="play-on" size={px(26)} color="#ffffff" />
      <Text style={[st.startText, {marginLeft: px(8)}]} numberOfLines={1}>
        {where && (where.vol || where.ch)
          ? [where.vol, where.ch ? chShort(where.ch) : ''].filter(Boolean).join(' · ')
          : (lastPath ? 'Continue' : 'Start') + (lastVol ? ` · ${lastVol.kind || 'Vol'} ${lastVol.n}` : b.vols.length && !lastPath ? ` · ${b.vols[0].kind || 'Vol'} ${b.vols[0].n}` : '')}
      </Text>
    </Pressable>
  );
  const pct = where ? Math.round(where.frac * 100) : 0;
  const progress = where ? (
    <View style={{height: progH, justifyContent: 'flex-end', paddingBottom: px(8)}}>
      <Text style={[st.infoLabel, {marginBottom: 0}]}>{b.files.length > 1 ? 'Progress · whole book' : 'Progress'}</Text>
      <View style={st.progBar}><View style={{width: `${Math.max(2, pct)}%`, height: '100%', backgroundColor: BLACK}} /></View>
      <Text style={[st.small, {marginTop: px(4)}]} numberOfLines={1}>
        {[where.chText || (where.pages ? `Page ${(where.page || 0) + 1} of ${where.pages}${where.vol ? ` in ${where.vol}` : ''}` : where.vol ? `At ${where.vol}` : ''), `${pct}%`].filter(Boolean).join(' · ')}
      </Text>
    </View>
  ) : null;
  return (
    <>
      <View style={st.header}>
        <IconBtn bare name="back" label="Back" onPress={onBack} iconSize={px(30)} />
        <View style={{flex: 1}} />
        <IconBtn name="refresh" label="Check this book's files again" dark={reloading} disabled={reloading} onPress={onReload} style={{marginRight: px(10)}} />
        <IconBtn name={m.fav ? 'heart-on' : 'heart'} label={m.fav ? 'Remove from favourites' : 'Favourite'} dark={!!m.fav} onPress={onFav} style={{marginRight: px(10)}} />
        <IconBtn name="collections" label="Collections" onPress={() => setColOpen(true)} style={{marginRight: px(10)}} />
        <IconBtn name="paste" label="Paste into note" onPress={() => setPasteOpen(true)} style={{marginRight: px(10)}} />
        <IconBtn name={marked ? 'bookmark-on' : 'bookmark'} label={marked ? 'Remove bookmark' : 'Bookmark'} onPress={onMark} style={{marginRight: px(10)}} />
        <IconBtn name="edit" label="Edit details" onPress={onEdit} style={{marginRight: px(6)}} />
        <IconBtn bare name="close" label="Close page" onPress={onBack} iconSize={px(30)} />
      </View>
      <View style={{height: titleH, paddingHorizontal: px(16), flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: '#888888'}}>
        <View style={{flex: 1}}>
          {author ? (
            <Pressable onPress={() => onFilter('a', author)} accessibilityLabel={`More by ${author}`} style={props.diff === 'author' && st.diffInline}>
              <Text style={st.byLine} numberOfLines={2}>{author}</Text>
            </Pressable>
          ) : props.diff === 'author' ? <Text style={[st.byLine, st.diffInline, {color: '#777777'}]}>No author</Text> : null}
          <Text style={[st.bookTitle, {fontSize: tFont, lineHeight: tLine}, props.diff === 'title' && st.diffInline]} numberOfLines={4}>{title}</Text>
        </View>
        <Pressable onPress={() => setStatusOpen(true)} style={[st.statusChip, {maxWidth: statusW}, m.reading && st.btnDark]} accessibilityLabel="Reading status">
          <StatusDot state={m.reading?.state} light={!!m.reading} />
          <Text style={[st.statusText, m.reading && {color: '#ffffff'}]} numberOfLines={1}>{readLabel(m.reading?.state)}</Text>
          <Icon name="down" size={px(20)} color={m.reading ? '#ffffff' : BLACK} />
        </Pressable>
      </View>
      <View style={{flex: 1, flexDirection: 'row'}}>
        <SwipeArea style={[st.bookLeft, {width: LW}]}>
          {scroll ? (
            <ScrollView contentContainerStyle={{padding: px(14)}}>
              {top}
              {ratingRow}
              <View style={{height: px(14)}} />
              {renderItems(left)}
              {progress}
              {start}
            </ScrollView>
          ) : (
            <>
              <View style={{flex: 1, paddingHorizontal: px(14), paddingTop: px(14), overflow: 'hidden'}}>
                {top}
                {ratingRow}
                <View style={{height: px(14)}} />
                <View style={{flex: 1, overflow: 'hidden'}} onLayout={fit(setLCap, lCap)}>{renderItems(lPages[lpg])}</View>
              </View>
              <View style={{paddingHorizontal: px(14), paddingBottom: px(10)}}>{progress}{start}</View>
              <View style={{paddingHorizontal: px(10)}}>
                <Arrows page={lpg} pages={lPages.length} onPage={setLp} name={lName(lpg)} />
              </View>
            </>
          )}
        </SwipeArea>
        <SwipeArea style={{flex: 1}}>
          {epubs.length ? (
            <View style={[st.rTabs, {paddingHorizontal: px(16), marginTop: px(8)}]}>
              {([['about', 'Description'], ['ch', 'Chapters']] as const).map(([k, t]) => (
                <Pressable key={k} onPress={() => setRTab(k)} style={[st.rTab, rTab === k && st.btnDark]} accessibilityLabel={t}>
                  <Text style={[st.rTabText, rTab === k && {color: '#ffffff'}]}>{t}</Text>
                </Pressable>
              ))}
              {!hasCh && epubs.every(f => tocs[f]) ? <Text style={st.small}>none inside</Text> : null}
            </View>
          ) : null}
          {rTab === 'ch' && epubs.length ? (
            <View style={{flex: 1, paddingHorizontal: px(12)}}>
              <ChaptersPane b={b} m={m} tocs={tocs} where={where} width={RW - px(24)} height={colH - tabsH - px(8)} startAt={props.chaptersAt || 'here'} onOpen={(f, x, i) => props.onReadAt?.(f, x, i)} onMarks={mk => props.onMarks?.(mk)} />
            </View>
          ) : scroll ? (
            <ScrollView contentContainerStyle={{padding: px(16)}}>{renderItems(right)}</ScrollView>
          ) : (
            <>
              <View style={{flex: 1, paddingHorizontal: px(16), paddingTop: px(12), overflow: 'hidden'}}>
                <View style={{flex: 1, overflow: 'hidden'}} onLayout={fit(setRCap, rCap)}>{renderItems(rPages[rpg])}</View>
              </View>
              <View style={{paddingHorizontal: px(12)}}>
                <Arrows page={rpg} pages={rPages.length} onPage={setRp} />
              </View>
            </>
          )}
        </SwipeArea>
      </View>
      {statusOpen ? (
        // a drop-down under the status button
        <View style={StyleSheet.absoluteFill}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => { setStatusOpen(false); setHistOpen(false); }} accessibilityLabel="Close" />
          <View style={[st.dropMenu, {top: px(64) + titleH / 2 + px(26), right: px(16)}]}>
            <ScrollView style={{maxHeight: CARD_H - px(330)}}>
            {allStates().map((r, k) => {
              const on = m.reading?.state === r.id;
              const mine = r.id.startsWith('c:');
              return (
                <Pressable key={r.id} onPress={() => { onReading(on ? null : r.id); setStatusOpen(false); }} style={[st.dropRow, k > 0 && st.dropLine, on && {backgroundColor: '#e6e6e6'}]} accessibilityLabel={r.label}>
                  <StatusDot state={r.id} />
                  <Text style={[st.statusText, {flex: 1, fontSize: px(18), marginLeft: px(10)}, on && {fontWeight: 'bold'}]} numberOfLines={1}>{r.label}</Text>
                  {on ? <Icon name="check" size={px(22)} /> : null}
                  {mine ? <IconBtn bare name="close" label={`Remove the status ${r.label}`} size={px(40)} iconSize={px(18)} onPress={() => props.onHideState?.(r.id)} /> : null}
                </Pressable>
              );
            })}
            </ScrollView>
            {newState === null ? (
              <Pressable onPress={() => setNewState('')} style={[st.dropRow, st.dropLine]} accessibilityLabel="Add your own status">
                <Icon name="plus" size={px(20)} />
                <Text style={[st.statusText, {flex: 1, fontSize: px(17), marginLeft: px(10)}]}>Add your own status</Text>
              </Pressable>
            ) : (
              <View style={[st.dropLine, {padding: px(10)}]}>
                <TextInput autoFocus value={newState} onChangeText={setNewState} placeholder="e.g. Waiting for translation" maxLength={30} style={[st.input, {width: px(276), marginBottom: px(8), height: px(42), paddingVertical: px(4), fontSize: px(16)}]} />
                <View style={{flexDirection: 'row'}}>
                  <Btn small label="Cancel" onPress={() => setNewState(null)} style={{flex: 1, marginRight: px(8)}} />
                  <Btn small dark label="Add" onPress={() => {
                    const id = newState.trim() ? props.onNewState?.(newState.trim()) : undefined;
                    setNewState(null);
                    if (id) { onReading(id); setStatusOpen(false); }
                  }} style={{flex: 1}} />
                </View>
              </View>
            )}
            {m.reading ? (
              <Pressable onPress={() => { onReading(null); setStatusOpen(false); }} style={[st.dropRow, st.dropLine]} accessibilityLabel="Clear status">
                <Icon name="close" size={px(20)} />
                <Text style={[st.statusText, {flex: 1, fontSize: px(17), marginLeft: px(10)}]}>Clear status</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => setHistOpen(!histOpen)} style={[st.dropRow, st.dropLine, {minHeight: px(44)}]} accessibilityLabel="History">
              <Text style={[st.small, {flex: 1}]}>{(m.reading?.history || []).length ? `History (${(m.reading?.history || []).length})` : 'No changes yet'}</Text>
              {(m.reading?.history || []).length ? <Icon name={histOpen ? 'up' : 'down'} size={px(18)} /> : null}
            </Pressable>
            {histOpen
              ? [...(m.reading?.history || [])].reverse().slice(0, 5).map((h, i) => (
                  <View key={i} style={[st.dropRow, {minHeight: px(36), paddingVertical: px(2)}]}>
                    <StatusDot state={h.state} />
                    <Text style={[st.small, {flex: 1, marginLeft: px(8), color: BLACK}]}>{readLabel(h.state)}</Text>
                    <Text style={st.small}>{dayTime(h.at)}</Text>
                  </View>
                ))
              : null}
          </View>
        </View>
      ) : null}
      {colOpen ? (
        <View style={st.sheetWrap}>
          <Pressable style={{flex: 1}} onPress={() => setColOpen(false)} accessibilityLabel="Close" />
          <View style={st.sheet}>
            <Pressable onPress={() => setColOpen(false)} hitSlop={px(12)} style={{alignItems: 'center'}}>
              <View style={st.handle} />
              <Text style={st.sheetTitle}>Collections</Text>
            </Pressable>
            <Text style={[st.hint, {marginTop: px(8)}]}>Ticked by hand, or automatically when the book fits a collection's rules.</Text>
            {collections.map(({c, on}) => (
              <TriRow key={c.id} label={c.name} state={on ? 1 : 0} onPress={() => onCollection(c, !on)} />
            ))}
            <Btn small icon="plus" label="New collection" onPress={() => { setColOpen(false); onNewCollection(); }} style={{marginTop: px(12)}} />
          </View>
        </View>
      ) : null}
      {nextUp ? (
        <View style={[st.inPanel, {flexDirection: 'row', alignItems: 'center', left: px(12), right: px(12), bottom: px(12)}]}>
          <View style={{flex: 1}}>
            <Text style={st.rowTitle}>{`You finished ${volName(b, nextUp.from) || 'this part'}`}</Text>
            <Text style={st.small} numberOfLines={1}>{`${title} · ${b.files.length - b.files.indexOf(nextUp.to)} ${partsWord(b.vols)} left`}</Text>
          </View>
          <Btn label="Later" onPress={() => props.onNextLater?.()} style={{marginRight: px(8)}} />
          <Btn dark icon="play-on" label={`Start ${volName(b, nextUp.to)}`} onPress={() => onRead(nextUp.to)} />
        </View>
      ) : null}
      {measureDesc}
      {notesOpen ? <NotesBoard title={title} notes={m.notes || []} onChange={onNotes} onClose={() => setNotesOpen(false)} /> : null}
      {pasteOpen ? <PasteSheet cover={cover} title={title} onPick={w => { setPasteOpen(false); onPaste(w); }} onClose={() => setPasteOpen(false)} /> : null}
    </>
  );
}

// ---------- paste a book into the note PurrinkShelf was opened from ----------
function PasteSheet({cover, title, onPick, onClose}: {cover: string | null; title: string; onPick: (w: 'cover' | 'details' | 'both' | 'copy') => void; onClose: () => void}) {
  const opt = (w: 'cover' | 'details' | 'both' | 'copy', icon: IconName, label: string, dark?: boolean) => (
    <Pressable onPress={() => onPick(w)} style={{flex: 1, alignItems: 'center'}} accessibilityLabel={label}>
      <View style={[st.round, dark && st.btnDark]}><Icon name={icon} size={px(30)} color={dark ? '#ffffff' : BLACK} /></View>
      <Text style={st.tileLabel}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={st.sheetWrap}>
      <Pressable style={{flex: 1}} onPress={onClose} accessibilityLabel="Close" />
      <View style={st.sheet}>
        <Pressable onPress={onClose} hitSlop={px(12)} style={{alignItems: 'center'}}>
          <View style={st.handle} />
          <Text style={st.sheetTitle}>Paste into your note</Text>
        </Pressable>
        <View style={{flexDirection: 'row', alignItems: 'center', marginTop: px(16), marginBottom: px(18)}}>
          <Cover uri={cover} w={px(60)} h={px(90)} title={title} />
          <Text style={[st.rowTitle, {flex: 1, marginLeft: px(14)}]} numberOfLines={2}>{title}</Text>
        </View>
        <View style={{flexDirection: 'row'}}>
          {opt('both', 'paste', 'Cover + details', true)}
          {opt('cover', 'image', 'Cover')}
          {opt('details', 'text', 'Details')}
          {opt('copy', 'copy', 'Copy text')}
        </View>
      </View>
    </View>
  );
}

// ---------- post-it notes on a book ----------
const NOTE_COLORS: {id: NoteColor; label: string; bg: string}[] = [
  {id: 'lemon', label: 'Lemon', bg: '#fbf0a0'},
  {id: 'rose', label: 'Rose', bg: '#f8cdd6'},
  {id: 'sky', label: 'Sky', bg: '#cde2f6'},
  {id: 'mint', label: 'Mint', bg: '#cfeed6'},
  {id: 'paper', label: 'Paper', bg: '#f2f2f2'},
];
const noteBg = (c: NoteColor) => (NOTE_COLORS.find(x => x.id === c) || NOTE_COLORS[0]).bg;

/** the little sticky note on the cover's bottom-right corner */
// a small sticky note with the count, for corners of covers
function NoteMark({notes}: {notes: Note[]}) {
  const sz = px(32);
  return (
    <View style={[st.postit, {transform: [{rotate: '-4deg'}]}, SKETCH && {borderRadius: px(5), overflow: 'hidden', borderWidth: 1.5, borderColor: BLACK}, {width: sz, height: sz, backgroundColor: noteBg(notes[0].color)}]} accessibilityLabel={`${notes.length} notes`}>
      <View style={[st.postitFold, {borderLeftWidth: px(8), borderTopWidth: px(8)}]} />
      <Text style={st.noteMarkNum}>{notes.length}</Text>
    </View>
  );
}

function PostIt({notes, onPress, style}: {notes: Note[]; onPress: () => void; style?: any}) {
  const n = notes.length;
  const sz = px(52);
  return (
    <Pressable onPress={onPress} hitSlop={px(6)} accessibilityLabel={n ? `${n} notes` : 'Add a note'} style={style}>
      <View style={[st.postit, SKETCH && {borderRadius: px(8), overflow: 'hidden', borderWidth: 1.5, borderColor: BLACK}, {width: sz, height: sz, backgroundColor: n ? noteBg(notes[0].color) : '#fbf0a0'}]}>
        <View style={st.postitFold} />
        {n ? (
          <>
            <Text style={st.postitNum}>{n}</Text>
            <Text style={st.postitLabel}>{n === 1 ? 'note' : 'notes'}</Text>
          </>
        ) : (
          <>
            <Text style={st.postitNum}>+</Text>
            <Text style={st.postitLabel}>note</Text>
          </>
        )}
      </View>
    </Pressable>
  );
}

// ---------- notes board: every note pinned up, a little crooked, like real sticky notes ----------
const tilt = (id: string, i: number) => {
  let h = 7 + i;
  for (let k = 0; k < id.length; k++) h = (h * 31 + id.charCodeAt(k)) % 997;
  return ((h % 9) - 4) * 0.9; // -3.6° … 3.6°, the same every time for a note
};
function NotesBoard({title, notes, onChange, onClose}: {title: string; notes: Note[]; onChange: (n: Note[]) => void; onClose: () => void}) {
  const [editing, setEditing] = useState<Note | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const startNew = () => setEditing({id: Date.now().toString(36), text: '', color: NOTE_COLORS[notes.length % NOTE_COLORS.length].id, at: Date.now()});
  const save = () => {
    if (!editing) return;
    const n = {...editing, title: editing.title?.trim() || undefined, text: editing.text.trim(), at: Date.now()};
    if (!n.text && !n.title) return setEditing(null);
    onChange(notes.some(x => x.id === n.id) ? notes.map(x => (x.id === n.id ? n : x)) : [...notes, n]);
    setEditing(null);
  };
  const boardW = CARD_W - px(36);
  const boardH = CARD_H - px(64) - px(96);
  const cols = 2;
  const slots = Math.min(MAX_NOTES, notes.length + (notes.length < MAX_NOTES && !picking ? 1 : 0));
  const rows = Math.max(2, Math.ceil(slots / cols));
  const nw = Math.floor(boardW / cols) - px(28);
  const nh = Math.floor(boardH / rows) - px(26);
  const lines = Math.max(2, Math.floor((nh - px(60) - (CAT ? px(16) : 0)) / px(25)));
  return (
    <View style={[StyleSheet.absoluteFill, {backgroundColor: '#ffffff'}]}>
      <View style={st.header}>
        <IconBtn bare name="back" label="Back to the book" onPress={onClose} iconSize={px(30)} />
        <View style={{flex: 1, marginLeft: CAT ? px(170) : px(6)}}>
          <Text style={st.headerName} numberOfLines={1}>Notes</Text>
          <Text style={st.small} numberOfLines={1}>{`${title}  ·  ${notes.length} / ${MAX_NOTES}`}</Text>
        </View>
        {!picking && notes.length ? <IconBtn name="trash" label="Choose notes to delete" onPress={() => { setPicking(true); setPicked([]); }} style={{marginRight: px(8)}} /> : null}
        <IconBtn bare name="close" label="Close notes" onPress={onClose} iconSize={px(30)} />
      </View>
      <View style={[st.board, {width: boardW, height: boardH}]}>
        {Array.from({length: rows}).map((_, r) => (
          <View key={r} style={{flexDirection: 'row', flex: 1}}>
            {Array.from({length: cols}).map((__, c) => {
              const i = r * cols + c;
              const n = notes[i];
              if (!n) {
                if (i === notes.length && notes.length < MAX_NOTES && !picking) {
                  return (
                    <View key={c} style={st.boardSlot}>
                      <Pressable onPress={startNew} style={[st.stickyNew, {width: nw, height: nh}]} accessibilityLabel="New note">
                        <Icon name="plus" size={px(34)} />
                        <Text style={[st.small, {marginTop: px(6)}]}>New note</Text>
                      </Pressable>
                    </View>
                  );
                }
                return <View key={c} style={st.boardSlot} />;
              }
              const sel = picked.includes(n.id);
              return (
                <View key={c} style={st.boardSlot}>
                  <Pressable
                    onPress={() => (picking ? setPicked(sel ? picked.filter(x => x !== n.id) : [...picked, n.id]) : setEditing(n))}
                    style={[st.sticky, SKETCH && {borderRadius: px(12)}, {width: nw, height: nh, backgroundColor: noteBg(n.color), transform: [{rotate: `${tilt(n.id, i)}deg`}]}, sel && {borderWidth: 3.5, borderColor: BLACK}]}
                    accessibilityLabel={picking ? `${sel ? 'Unselect' : 'Select'} note ${i + 1}` : `Note ${i + 1}: ${n.title || n.text.slice(0, 30)}`}>
                    <View style={st.pin} />{CAT ? <PawTrail /> : null}
                    {n.title ? <Text style={st.stickyTitle} numberOfLines={1}>{n.title}</Text> : null}
                    {n.rating ? <View style={{marginBottom: px(4)}}><Stars value={n.rating} size={px(20)} /></View> : null}
                    <Text style={st.stickyText} numberOfLines={(n.title ? lines - 1 : lines) - (n.rating ? 1 : 0)}>{n.text}</Text>
                    <Text style={st.stickyDate}>{dateText(n.at)}</Text>
                    {picking ? (
                      <View style={[st.pickMark, sel && st.btnDark]}>{sel ? <Icon name="check" size={px(22)} color="#ffffff" /> : null}</View>
                    ) : null}
                  </Pressable>
                </View>
              );
            })}
          </View>
        ))}
      </View>
      <View style={st.boardBar}>
        {picking ? (
          <>
            <Text style={[st.small, {position: 'absolute', left: px(20)}]}>{picked.length ? `${picked.length} to delete` : 'Tap the notes to delete'}</Text>
            <IconBtn name="close" label="Cancel deleting" onPress={() => { setPicking(false); setPicked([]); }} size={px(56)} style={{marginRight: px(16)}} />
            <IconBtn
              dark
              name="check"
              label="Delete the chosen notes"
              disabled={!picked.length}
              onPress={() => { onChange(notes.filter(x => !picked.includes(x.id))); setPicking(false); setPicked([]); }}
              size={px(56)}
            />
          </>
        ) : (
          <Text style={st.small}>{notes.length ? 'Tap a note to read or change it.' : 'Pin up to five notes: thoughts, quotes, where you stopped.'}</Text>
        )}
      </View>
      {editing ? (
        <View style={[st.modalWrap, {justifyContent: 'flex-start', paddingTop: px(84)}]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={save} accessibilityLabel="Save and close" />
          {/* sits at the top of the board so the keyboard (bottom half) never covers what you type */}
          <View style={[st.sticky, {width: CARD_W - px(80), height: Math.round(CARD_H * 0.46), backgroundColor: noteBg(editing.color), padding: px(22)}]}>
            <TextInput style={st.noteTitleInput} value={editing.title || ''} onChangeText={t => setEditing({...editing, title: t})} placeholder="Title (optional)" placeholderTextColor="#666666" maxLength={40} />
            <View style={{flexDirection: 'row', alignItems: 'center', marginBottom: px(8)}}>
              <Text style={[st.small, {marginRight: px(10)}]}>Your rating</Text>
              <Stars value={editing.rating} onChange={r => setEditing({...editing, rating: r})} />
              {editing.rating ? <Text style={[st.small, {marginLeft: px(6)}]}>tap again to clear</Text> : null}
            </View>
            <TextInput
              style={st.noteTextInput}
              value={editing.text}
              onChangeText={t => setEditing({...editing, text: t})}
              placeholder="Your thoughts, a favourite line, where you stopped…"
              placeholderTextColor="#666666"
              multiline
              maxLength={500}
            />
            <View style={{flexDirection: 'row', alignItems: 'center', marginTop: px(10)}}>
              {NOTE_COLORS.map(c => (
                <Pressable key={c.id} onPress={() => setEditing({...editing, color: c.id})} style={{marginRight: px(10)}} accessibilityLabel={c.label}>
                  <View style={[st.swatch, {backgroundColor: c.bg}, editing.color === c.id && {borderWidth: 3.5}]}>{editing.color === c.id ? <Icon name="check" size={px(20)} /> : null}</View>
                </Pressable>
              ))}
              <View style={{flex: 1}} />
              <Text style={[st.small, {marginRight: px(10)}]}>{`${editing.text.length} / 500`}</Text>
              <IconBtn name="close" label="Cancel" onPress={() => setEditing(null)} style={{marginRight: px(8)}} />
              <IconBtn dark name="check" label="Save note" onPress={save} />
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function Stars({value, onChange, size = px(30)}: {value?: number; onChange?: (n: number | undefined) => void; size?: number}) {
  const v = value || 0;
  return (
    <View style={{flexDirection: 'row', alignItems: 'center'}}>
      {[1, 2, 3, 4, 5].map(n =>
        onChange ? (
          <Pressable key={n} onPress={() => onChange(n === v ? undefined : n)} hitSlop={6} style={{marginRight: px(4)}} accessibilityLabel={`${n} star${n > 1 ? 's' : ''}`}>
            <Icon name={n <= v ? 'star-on' : 'star'} size={size} />
          </Pressable>
        ) : (
          <View key={n} style={{marginRight: px(1)}}><Icon name={n <= Math.round(v) ? 'star-on' : 'star'} size={size} /></View>
        ),
      )}
    </View>
  );
}

// ---------- profile: your reading, in numbers ----------
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function streaks(days: string[]): {now: number; best: number; month: number} {
  const set = new Set(days);
  const d = new Date();
  if (!set.has(dayKey(d))) d.setDate(d.getDate() - 1); // today not read yet: the streak still counts until tonight
  let now = 0;
  while (set.has(dayKey(d))) { now++; d.setDate(d.getDate() - 1); }
  const sorted = [...set].sort();
  let best = 0, run = 0, prev = '';
  for (const k of sorted) {
    const p = new Date(k + 'T12:00:00');
    p.setDate(p.getDate() - 1);
    run = prev === dayKey(p) ? run + 1 : 1;
    best = Math.max(best, run);
    prev = k;
  }
  const ym = dayKey(new Date()).slice(0, 7);
  return {now, best, month: sorted.filter(k => k.startsWith(ym)).length};
}
const MON1 = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
function ProfilePage({index, days, wishes, onQuotes, onWish, onGenre, onFilter, parts, goal}: {
  parts: Settings['profile'];
  goal: number;
  index: Found[];
  days: string[];
  wishes: number;
  onQuotes: () => void;
  onWish: () => void;
  onGenre: (g: string) => void;
  onFilter: (flag: string) => void;
}) {
  const year = new Date().getFullYear();
  const done = index.flatMap(f => (f.meta.reading?.history || []).filter(h => h.state === 'completed').map(h => ({f, at: h.at})));
  const thisYear = done.filter(x => new Date(x.at).getFullYear() === year).length;
  const now = index.filter(f => f.meta.reading?.state === 'reading' || f.meta.reading?.state === 'rereading').length;
  const favs = index.filter(f => f.meta.fav).length;
  const notes = index.reduce((n, f) => n + (f.meta.notes?.length || 0), 0);
  const rated = index.filter(f => ratingOf(f.meta)).length;
  // the last 12 months, oldest first
  const months = Array.from({length: 12}, (_, i) => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - 11 + i);
    const n = done.filter(x => { const t = new Date(x.at); return t.getFullYear() === d.getFullYear() && t.getMonth() === d.getMonth(); }).length;
    return {label: MON1[d.getMonth()], n, first: d.getMonth() === 0 || i === 0, year: d.getFullYear()};
  });
  const top = Math.max(1, ...months.map(m => m.n));
  const s = streaks(days);
  // genres of the books you've read (or are reading); all books when there's nothing yet
  const readish = index.filter(f => f.meta.reading && f.meta.reading.state !== 'plan');
  const pool = readish.length ? readish : index;
  const gc: {[g: string]: number} = {};
  pool.forEach(f => (f.meta.genres || []).forEach(g => (gc[g] = (gc[g] || 0) + 1)));
  const genres = Object.entries(gc).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
  const gTop = Math.max(1, ...genres.map(g => g[1]));
  const extraRow = parts.goal || parts.time;
  const chartH = extraRow ? px(92) : px(190);
  const yearDone = done.filter(x => new Date(x.at).getFullYear() === year);
  const minutes = yearDone.reduce((n, x) => n + readMinutes(x.f.meta), 0);
  const measured = yearDone.filter(x => x.f.meta.length).length;
  const g = goal || 12;
  // where you should be by today, to finish the goal on time
  const dayOfYear = Math.floor((Date.now() - new Date(year, 0, 1).getTime()) / 86400000) + 1;
  const onTrack = Math.round((g * dayOfYear) / 365);
  const stat = (n: number | string, label: string, flag?: string) => (
    <Pressable key={label} onPress={flag ? () => onFilter(flag) : undefined} disabled={!flag} style={st.statTile} accessibilityLabel={`${n} ${label}`}>
      <Text style={st.statNum}>{n}</Text>
      <Text style={st.statLabel} numberOfLines={2}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{flex: 1, paddingHorizontal: px(16), paddingTop: px(12)}}>
      <View style={{flexDirection: 'row'}}>
        {stat(index.length, 'books in your libraries')}
        {stat(thisYear, `finished in ${year}`, 'f:finished')}
        {stat(now, 'reading now', 'f:inprogress')}
        {stat(favs, 'favourites', 'f:fav')}
      </View>
      {extraRow ? (
        <View style={{flexDirection: 'row', marginTop: px(14)}}>
          {parts.goal ? (
            <View style={[st.profCard, {flex: 1.3, marginRight: parts.time ? px(14) : 0}]}>
              <View style={{flexDirection: 'row', alignItems: 'baseline'}}>
                <Text style={[st.rowTitle, {flex: 1}]}>{`${year} reading goal`}</Text>
                <Text style={st.small}>{`${thisYear} / ${g} books`}</Text>
              </View>
              <View style={{height: px(18), borderRadius: px(9), borderWidth: 2, borderColor: BLACK, marginTop: px(10), overflow: 'hidden'}}>
                <View style={{width: `${Math.min(100, Math.round((thisYear / g) * 100))}%`, height: '100%', backgroundColor: BLACK}} />
              </View>
              <Text style={[st.small, {marginTop: px(6)}]}>
                {thisYear >= g ? 'Done! Every book from here is a bonus.' : thisYear >= onTrack ? `On track: ${g - thisYear} to go.` : `${onTrack - thisYear} behind where you'd be by now. ${g - thisYear} to go.`}
              </Text>
            </View>
          ) : null}
          {parts.time ? (
            <View style={[st.profCard, {flex: 1}]}>
              <Text style={st.rowTitle}>Time spent reading</Text>
              <View style={{flexDirection: 'row', alignItems: 'baseline', marginTop: px(4)}}>
                <Text style={[st.statNum, {fontSize: px(30)}]}>{minutes ? hoursText(minutes) : '–'}</Text>
                <Text style={[st.small, {marginLeft: px(6)}]}>{`in ${year}`}</Text>
              </View>
              <Text style={[st.small, {fontSize: px(13)}]}>{measured ? `About, from the length of ${measured} finished book${measured === 1 ? '' : 's'}.` : 'Shows once finished books have been measured (EPUBs).'}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
      {parts.chart ? (
      <View style={[st.profCard, {marginTop: px(14)}]}>
        <View style={{flexDirection: 'row', alignItems: 'baseline'}}>
          <Text style={[st.rowTitle, {flex: 1}]}>Finished, last 12 months</Text>
          <Text style={st.small}>{`${months.reduce((n, m) => n + m.n, 0)} books`}</Text>
        </View>
        <View style={{flexDirection: 'row', alignItems: 'flex-end', height: chartH + px(22), marginTop: px(10)}}>
          {months.map((m, i) => (
            <View key={i} style={{flex: 1, alignItems: 'center'}}>
              {m.n ? <Text style={[st.small, {fontSize: px(13)}]}>{m.n}</Text> : null}
              <View style={{width: '58%', height: Math.max(px(3), Math.round((m.n / top) * chartH)), backgroundColor: m.n ? BLACK : '#cccccc', borderTopLeftRadius: px(6), borderTopRightRadius: px(6)}} />
            </View>
          ))}
        </View>
        <View style={{flexDirection: 'row', borderTopWidth: 1.5, borderColor: BLACK, paddingTop: px(4)}}>
          {months.map((m, i) => (
            <View key={i} style={{flex: 1, alignItems: 'center'}}>
              <Text style={[st.small, {fontSize: px(13)}, m.first && {fontWeight: 'bold'}]}>{m.label}</Text>
              <Text style={[st.small, {fontSize: px(11), color: '#666666'}]}>{m.first ? `'${String(m.year).slice(2)}` : ' '}</Text>
            </View>
          ))}
        </View>
      </View>
      ) : null}
      {parts.streak || parts.genres ? (
      <View style={{flexDirection: 'row', marginTop: px(14)}}>
        {parts.streak ? (
        <View style={[st.profCard, {flex: 1, marginRight: parts.genres ? px(14) : 0}]}>
          <Text style={st.rowTitle}>Reading days</Text>
          <View style={{flexDirection: 'row', alignItems: 'baseline', marginTop: px(8)}}>
            <Text style={st.statNum}>{s.now}</Text>
            <Text style={[st.small, {marginLeft: px(6)}]}>{`day${s.now === 1 ? '' : 's'} in a row`}</Text>
          </View>
          <Text style={[st.small, {marginTop: px(6)}]}>{`Longest: ${s.best} day${s.best === 1 ? '' : 's'}`}</Text>
          <Text style={[st.small, {marginTop: px(2)}]}>{`This month: ${s.month} day${s.month === 1 ? '' : 's'}`}</Text>
          <Text style={[st.small, {marginTop: px(8), color: '#666666', fontSize: px(13)}]}>A day counts when you open a book.</Text>
        </View>
        ) : null}
        {parts.genres ? (
        <View style={[st.profCard, {flex: 1.3}]}>
          <Text style={st.rowTitle}>{readish.length ? 'Genres you read most' : 'Genres in your libraries'}</Text>
          {genres.length ? (
            genres.map(([g, n]) => (
              <Pressable key={g} onPress={() => onGenre(g)} style={{flexDirection: 'row', alignItems: 'center', marginTop: px(8)}} accessibilityLabel={`${g}, ${n} books`}>
                <Text style={[st.small, {width: px(120)}]} numberOfLines={1}>{g}</Text>
                <View style={{flex: 1, height: px(14), justifyContent: 'center'}}>
                  <View style={{width: `${Math.max(6, Math.round((n / gTop) * 100))}%`, height: px(14), borderRadius: px(7), backgroundColor: BLACK}} />
                </View>
                <Text style={[st.small, {width: px(30), textAlign: 'right'}]}>{n}</Text>
              </Pressable>
            ))
          ) : (
            <Text style={[st.small, {marginTop: px(8)}]}>Add genres to your books to see them here.</Text>
          )}
        </View>
        ) : null}
      </View>
      ) : null}
      <View style={{flexDirection: 'row', marginTop: px(14)}}>
        <Pressable onPress={onQuotes} style={[st.profLink, {marginRight: px(14)}]} accessibilityLabel="Notes and quotes">
          <Icon name="quote" size={px(34)} />
          <View style={{marginLeft: px(12), flex: 1}}>
            <Text style={st.rowTitle}>Notes and quotes</Text>
            <Text style={st.small}>{`${notes} note${notes === 1 ? '' : 's'}  ·  ${rated} rated book${rated === 1 ? '' : 's'}`}</Text>
          </View>
          <Icon name="forward" size={px(24)} />
        </Pressable>
        <Pressable onPress={onWish} style={st.profLink} accessibilityLabel="Wishlist">
          <Icon name="wish" size={px(34)} />
          <View style={{marginLeft: px(12), flex: 1}}>
            <Text style={st.rowTitle}>Wishlist</Text>
            <Text style={st.small}>{`${wishes} book${wishes === 1 ? '' : 's'} to find`}</Text>
          </View>
          <Icon name="forward" size={px(24)} />
        </Pressable>
      </View>
    </View>
  );
}

// ---------- notes and quotes: every note from every book on one board ----------
function QuotesPage({index, cover, onOpen}: {index: Found[]; cover: (f: Found) => string | null; onOpen: (f: Found) => void}) {
  const [q, setQ] = useState('');
  const [pg, setPg] = useState(0);
  const [onlyRated, setOnlyRated] = useState(false);
  const all = index
    .flatMap(f => (f.meta.notes || []).map(n => ({f, n, title: shownTitle(f.book, f.meta)})))
    .sort((a, b) => b.n.at - a.n.at);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = all.filter(x => (!onlyRated || x.n.rating) && words.every(w => `${x.n.title || ''} ${x.n.text} ${x.title}`.toLowerCase().includes(w)));
  const cols = 2, rows = 3, per = cols * rows;
  const pages = Math.max(1, Math.ceil(list.length / per));
  const p = Math.min(pg, pages - 1);
  const boardW = W - px(32);
  const boardH = H - px(64) - px(84) - px(64) - TASK_H - px(20);
  const nw = Math.floor(boardW / cols) - px(30);
  const nh = Math.floor(boardH / rows) - px(26);
  const lines = Math.max(2, Math.floor((nh - px(96) - (CAT ? px(16) : 0)) / px(25)));
  return (
    <>
      <View style={[st.searchRow, {flexDirection: 'row', alignItems: 'center'}]}>
        <View style={[st.searchBox, {flex: 1}]}>
          <Icon name="search" size={px(24)} />
          <TextInput style={[st.searchInput, {marginLeft: px(8)}]} value={q} onChangeText={t => { setQ(t); setPg(0); }} placeholder="Search your notes and quotes" placeholderTextColor="#666666" />
          {q ? <Pressable onPress={() => setQ('')} accessibilityLabel="Clear search"><Icon name="close" size={px(22)} /></Pressable> : null}
        </View>
        <View style={{marginLeft: px(10)}}><Pill toggle label="Rated" active={onlyRated} onPress={() => { setOnlyRated(!onlyRated); setPg(0); }} /></View>
      </View>
      <View style={[st.board, {width: boardW, height: boardH, marginTop: 0}]}>
        {!list.length ? (
          <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', padding: px(30)}}>
            {CAT ? <CatImg name="sitting" w={px(120)} /> : <Icon name="quote" size={px(44)} />}
            <Text style={[st.para, {textAlign: 'center', marginTop: px(10)}]}>{all.length ? 'No notes match.' : 'Notes you pin on books show up here, all together. Open a book and tap the sticky note to add one.'}</Text>
          </View>
        ) : (
          Array.from({length: rows}).map((_, r) => (
            <View key={r} style={{flexDirection: 'row', flex: 1}}>
              {list.slice(p * per + r * cols, p * per + r * cols + cols).map((x, c) => (
                <View key={x.f.lib.path + x.f.book.key + x.n.id} style={st.boardSlot}>
                  <Pressable onPress={() => onOpen(x.f)} style={[st.sticky, {width: nw, height: nh, backgroundColor: noteBg(x.n.color), transform: [{rotate: `${tilt(x.n.id, r * cols + c)}deg`}]}]} accessibilityLabel={`Note on ${x.title}: ${x.n.title || x.n.text.slice(0, 40)}`}>
                    <View style={st.pin} />{CAT ? <PawTrail /> : null}
                    <View style={{flexDirection: 'row', alignItems: 'center', marginBottom: px(6)}}>
                      <Cover uri={cover(x.f)} w={px(30)} h={px(45)} title={x.title} />
                      <View style={{flex: 1, marginLeft: px(8)}}>
                        <Text style={[st.small, {fontWeight: 'bold', color: BLACK}]} numberOfLines={1}>{x.title}</Text>
                        {x.n.rating ? <Stars value={x.n.rating} size={px(16)} /> : <Text style={[st.small, {fontSize: px(12)}]}>{dateText(x.n.at)}</Text>}
                      </View>
                    </View>
                    {x.n.title ? <Text style={st.stickyTitle} numberOfLines={1}>{x.n.title}</Text> : null}
                    <Text style={st.stickyText} numberOfLines={x.n.title ? lines - 1 : lines}>{x.n.text}</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          ))
        )}
      </View>
      <View style={[st.pager, st.pagerClear]}>
        <IconBtn name="back" label="Previous page" disabled={p <= 0} onPress={() => setPg(p - 1)} />
        <Text style={st.pageText}>{`${list.length} note${list.length === 1 ? '' : 's'}  ·  ${p + 1} / ${pages}`}</Text>
        <IconBtn name="forward" label="Next page" disabled={p >= pages - 1} onPress={() => setPg(p + 1)} />
      </View>
    </>
  );
}

// ---------- wishlist: books you want but don't have yet ----------
function WishlistPage({wishes, onChange}: {wishes: Wish[]; onChange: (w: Wish[]) => void}) {
  const [editing, setEditing] = useState<Wish | null>(null);
  const [edit, setEdit] = useState(false);
  const [pg, setPg] = useState(0);
  const per = 6;
  const pages = Math.max(1, Math.ceil(wishes.length / per));
  const p = Math.min(pg, pages - 1);
  const save = () => {
    if (!editing) return;
    const w = {...editing, title: editing.title.trim(), author: editing.author?.trim() || undefined, where: editing.where?.trim() || undefined, note: editing.note?.trim() || undefined};
    if (!w.title) return setEditing(null);
    onChange(wishes.some(x => x.id === w.id) ? wishes.map(x => (x.id === w.id ? w : x)) : [w, ...wishes]);
    setEditing(null);
  };
  const field = (label: string, k: 'title' | 'author' | 'where' | 'note', ph: string, multi?: boolean) =>
    editing ? (
      <View style={{marginBottom: px(8)}}>
        <Text style={[st.small, {marginBottom: px(3)}]}>{label}</Text>
        <TextInput style={[st.input, multi && {height: px(80), textAlignVertical: 'top'}]} value={editing[k] || ''} onChangeText={t => setEditing({...editing, [k]: t})} placeholder={ph} placeholderTextColor="#888888" multiline={multi} maxLength={multi ? 300 : 120} />
      </View>
    ) : null;
  return (
    <>
      <View style={st.editBar}>
        <Text style={[st.small, {flex: 1, color: BLACK}]}>{edit ? 'Tap ✕ to take a book off the list.' : 'When a book with the same name turns up in a library, it comes off this list by itself.'}</Text>
        {wishes.length ? <IconBtn name={edit ? 'check' : 'edit'} dark={edit} label={edit ? 'Done editing' : 'Edit the wishlist'} onPress={() => setEdit(!edit)} style={{marginLeft: px(10)}} /> : null}
      </View>
      <View style={{flex: 1, paddingHorizontal: px(16)}}>
        {!wishes.length ? (
          <View style={{flex: 1, alignItems: 'center', justifyContent: 'center', padding: px(30)}}>
            {CAT ? <CatImg name="loaf" w={px(150)} /> : <Icon name="wish" size={px(48)} />}
            <Text style={[st.para, {textAlign: 'center', marginTop: px(10)}]}>Books you want to read but don't have yet. Tap + to add one.</Text>
          </View>
        ) : (
          wishes.slice(p * per, p * per + per).map(w => (
            <Pressable key={w.id} onPress={() => (edit ? undefined : setEditing(w))} style={st.wishRow} accessibilityLabel={`${w.title}${w.author ? ' by ' + w.author : ''}`}>
              <View style={st.wishSpine}><Icon name="wish" size={px(26)} /></View>
              <View style={{flex: 1, marginLeft: px(12)}}>
                {w.author ? <Text style={st.byLineSmall} numberOfLines={1}>{w.author}</Text> : null}
                <Text style={st.rowTitle} numberOfLines={1}>{w.title}</Text>
                <Text style={[st.small, {marginTop: px(2)}]} numberOfLines={2}>{[w.where ? `Where: ${w.where}` : '', w.note || '', `Added ${dateText(w.added)}`].filter(Boolean).join('  ·  ')}</Text>
              </View>
              {edit ? <IconBtn name="close" label={`Take ${w.title} off the list`} onPress={() => onChange(wishes.filter(x => x.id !== w.id))} /> : <Icon name="forward" size={px(22)} />}
            </Pressable>
          ))
        )}
      </View>
      <View style={[st.pager, st.pagerClear]}>
        <IconBtn name="back" label="Previous page" disabled={p <= 0} onPress={() => setPg(p - 1)} />
        <Text style={st.pageText}>{`${wishes.length} book${wishes.length === 1 ? '' : 's'}  ·  ${p + 1} / ${pages}`}</Text>
        <IconBtn name="forward" label="Next page" disabled={p >= pages - 1} onPress={() => setPg(p + 1)} />
      </View>
      <Pressable onPress={() => setEditing({id: Date.now().toString(36), title: '', added: Date.now()})} style={st.fab} accessibilityLabel="Add a book to the wishlist">
        <Icon name="plus" size={px(34)} color="#ffffff" />
      </Pressable>
      {editing ? (
        <View style={[st.modalWrap, {justifyContent: 'flex-start', paddingTop: px(70)}]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setEditing(null)} accessibilityLabel="Cancel" />
          <View style={[st.profCard, {width: W - px(80), backgroundColor: '#ffffff', padding: px(20)}]}>
            <Text style={[st.rowTitle, {fontSize: px(21), marginBottom: px(10)}]}>{wishes.some(x => x.id === editing.id) ? 'Wishlist book' : 'Add to your wishlist'}</Text>
            {field('Title', 'title', 'The book you want')}
            {field('Author', 'author', 'Optional')}
            {field('Where to get it', 'where', 'A shop, a site, a friend… (optional)')}
            {field('Note', 'note', 'Why you want it, who recommended it… (optional)', true)}
            <View style={{flexDirection: 'row', justifyContent: 'flex-end', marginTop: px(6)}}>
              <IconBtn name="close" label="Cancel" onPress={() => setEditing(null)} style={{marginRight: px(10)}} />
              <IconBtn dark name="check" label="Save" disabled={!editing.title.trim()} onPress={save} />
            </View>
          </View>
        </View>
      ) : null}
    </>
  );
}

// ---------- taskbar ----------



type Tab = 'library' | 'new' | 'home' | 'bookmarks' | 'profile';
function Taskbar({tab, onTab, newCount}: {tab: Tab; onTab: (t: Tab) => void; newCount: number}) {
  const items: {t: Tab; icon: IconName; label: string}[] = [
    {t: 'library', icon: 'library', label: 'Library'},
    {t: 'new', icon: 'new', label: 'Newly added'},
    {t: 'home', icon: 'home', label: 'Home'},
    {t: 'bookmarks', icon: 'collections', label: 'Collections'},
    {t: 'profile', icon: 'profile', label: 'Profile'},
  ];
  const short: {[t in Tab]: string} = {library: 'Library', new: 'New', home: 'Home', bookmarks: 'Collections', profile: 'Profile'};
  return (
    <RNView style={st.taskbarBox} collapsable={false}>
    <View style={st.taskbar} testID="taskbar">
      {items.map(({t, icon, label}) => {
        const on = t === tab;
        const badge =
          t === 'new' && newCount > 0 ? (
            <View style={[st.badge, {top: on ? px(2) : 0, right: on ? px(2) : 0}]}>
              <Text style={st.badgeText}>{newCount > 99 ? '99+' : newCount}</Text>
            </View>
          ) : null;
        return (
          <Pressable key={t} onPress={() => onTab(t)} style={st.task} accessibilityRole="button" accessibilityLabel={label}>
            {on ? (
              <>
                {/* the open tab sits in a dip cut into the bar, like a call-to-action button */}
                {/* one smooth curve: flat bar, soft shoulder, round dip around the button, soft shoulder */}
                <Image source={DIP_IMG} style={st.dip} resizeMode="stretch" />
                {CAT ? <CatImg name="ears" w={px(32)} style={{position: 'absolute', top: -px(8) - px(2), alignSelf: 'center'}} /> : null}
                <View style={st.taskCta}>
                  <Icon name={icon} size={px(26)} />
                  {badge}
                </View>
                <Text style={[st.taskLabel, st.taskLabelOn]} numberOfLines={1}>{short[t]}</Text>
              </>
            ) : (
              <>
                <View style={{marginTop: px(6), paddingTop: px(6), paddingHorizontal: px(12)}}>
                  <Icon name={icon} size={px(28)} color="#555555" />
                  {badge}
                </View>
                <Text style={st.taskLabel} numberOfLines={1}>{short[t]}</Text>
              </>
            )}
          </Pressable>
        );
      })}
    </View>
    </RNView>
  );
}

// ---------- settings: a sheet that slides over the page ----------
function Seg({options}: {options: {label: React.ReactNode; on: boolean; onPress: () => void}[]}) {
  return (
    <View style={st.seg}>
      {options.map((o, i) => (
        <Pressable key={i} onPress={o.onPress} style={[st.segItem, o.on && st.segOn]}>
          {typeof o.label === 'string' ? <Text style={[st.segText, o.on && {fontWeight: 'bold'}]}>{o.label}</Text> : o.label}
        </Pressable>
      ))}
    </View>
  );
}
function Tile({label, children}: {label: string; children: React.ReactNode}) {
  return (
    <View style={{flex: 1, alignItems: 'center', marginHorizontal: px(6)}}>
      <View style={st.tile}>{children}</View>
      <Text style={st.tileLabel}>{label}</Text>
    </View>
  );
}
function RoundBtn({label, note, onPress, children, dim}: {label: string; note?: string; onPress: () => void; children: React.ReactNode; dim?: boolean}) {
  return (
    <Pressable onPress={onPress} disabled={dim} style={[{flex: 1, alignItems: 'center'}, dim && st.dim]}>
      <View style={st.round}>{children}</View>
      <Text style={st.tileLabel}>{label}</Text>
      {note ? <Text style={[st.tileLabel, {marginTop: 0}]}>{note}</Text> : null}
    </Pressable>
  );
}
function MiniIcon({kind, on}: {kind: 'list' | 'grid'; on: boolean}) {
  return <View style={{opacity: on ? 1 : 0.5}}><Icon name={kind} size={px(28)} /></View>;
}
type SetPage = 'main' | 'look' | 'show' | 'about' | 'license' | 'book' | 'filters' | 'ao3' | 'calibre';
function SettingsSheet({settings, change, onClose, onLibraries, onClearSearches, onClearHistory, counts, onHelp, onPerms, permNote, libs, lib, onLib, onActivity, activityCount, start, calibre, ao3Count}: {
  start?: SetPage;
  calibre: {waiting: number; decided: number; last?: number; onOpen: () => void; onSync: () => void};
  ao3Count: number;
  onActivity: () => void;
  activityCount: number;
  libs: Lib[];
  lib: Lib | null;
  onLib: (l: Lib) => void;
  missing?: Settings['missing'];
  onHelp: () => void;
  onPerms: () => void;
  permNote: string;
  settings: Settings;
  change: (p: Partial<Settings>) => void;
  onClose: () => void;
  onLibraries: () => void;
  onClearSearches: () => void;
  onClearHistory: () => void;
  counts: {searches: number; recent: number};
}) {
  const view = (key: 'libraryGrid' | 'volumeGrid') => (
    <Seg
      options={[
        {label: <MiniIcon kind="list" on={!settings[key]} />, on: !settings[key], onPress: () => change({[key]: false})},
        {label: <MiniIcon kind="grid" on={settings[key]} />, on: settings[key], onPress: () => change({[key]: true})},
      ]}
    />
  );
  const [page, setPage] = useState<SetPage>(start || 'main');
  const [licPg, setLicPg] = useState(0);
  const back = () => (start && page === start ? onClose() : setPage(page === 'license' ? 'about' : 'main'));
  const sec = (t: string, top = px(18)) => <Text style={[st.section, st.showSection, {marginTop: top}]}>{t}</Text>;
  const foot = (
    <>
      <View style={{flex: 1}} />
      <Text style={[st.small, {marginBottom: px(4), textAlign: 'center', color: '#666666'}]}>Changes apply straight away.</Text>
    </>
  );
  if (page === 'book') {
    return (
      <ModalCard onOutside={back}>
        <CardHeader title="Book pages" onBack={back} onClose={onClose} />
        <View style={[st.pad, {flex: 1}]}>
          {sec('Show first on the right side', px(4))}
          <Seg options={[
            {label: 'Description', on: settings.bookFirst === 'about', onPress: () => change({bookFirst: 'about'})},
            {label: 'Chapters', on: settings.bookFirst === 'chapters', onPress: () => change({bookFirst: 'chapters'})},
            {label: 'Once started', on: settings.bookFirst === 'started', onPress: () => change({bookFirst: 'started'})},
          ]} />
          <Text style={[st.small, {marginTop: px(6)}]}>{settings.bookFirst === 'started' ? "Once started: Description for books you haven't opened yet, Chapters for books you're partway through." : 'The other one is a tap away on the tab next to it. Chapters show for EPUB books.'}</Text>
          {sec('Description')}
          <Seg options={[{label: 'Turn pages with arrows', on: settings.paging === 'arrows', onPress: () => change({paging: 'arrows'})}, {label: 'Scroll', on: settings.paging === 'scroll', onPress: () => change({paging: 'scroll'})}]} />
          {sec('Chapters list')}
          <Seg options={[{label: 'Open at where I am', on: settings.chaptersAt !== 'start', onPress: () => change({chaptersAt: 'here'})}, {label: 'Start from Ch 1', on: settings.chaptersAt === 'start', onPress: () => change({chaptersAt: 'start'})}]} />
          <Text style={[st.small, {marginTop: px(6)}]}>{'"Where I am" comes from the last time you opened PurrinkShelf from inside the book (the toolbar in the reader).'}</Text>
          {foot}
        </View>
      </ModalCard>
    );
  }
  if (page === 'filters') {
    const ALL = ['g', 't', 'a', 'w', 's', 'l', 'F', 'S', 'H', 'R', 'f'];
    const tabs = settings.filterTabs;
    const rest = ALL.filter(k => !tabs.includes(k));
    const flip = (k: string) => change({filterTabs: tabs.includes(k) ? tabs.filter(x => x !== k) : [...tabs, k]});
    const up = (k: string) => { const i = tabs.indexOf(k); if (i > 0) { const n = [...tabs]; n.splice(i, 1); n.splice(i - 1, 0, k); change({filterTabs: n}); } };
    const keyLabel = (k: string) => (k.startsWith('f:') ? FLAGS.find(f => f.k === k)?.label || k : k.slice(k.indexOf(':') + 1));
    const often = Object.entries(settings.tapped).sort((a, b) => b[1] - a[1]).map(([k]) => k).filter(k => !settings.quick.includes(k)).slice(0, 8);
    return (
      <ModalCard onOutside={back}>
        <CardHeader title="Filters" onBack={back} onClose={onClose} />
        <View style={[st.pad, {flex: 1}]}>
          {sec('Order of genres and tags', px(4))}
          <Seg options={[{label: 'Most books', on: settings.filterOrder === 'count', onPress: () => change({filterOrder: 'count'})}, {label: 'A–Z', on: settings.filterOrder === 'alpha', onPress: () => change({filterOrder: 'alpha'})}, {label: 'Most tapped', on: settings.filterOrder === 'tapped', onPress: () => change({filterOrder: 'tapped'})}]} />
          {sec('Tags look', px(14))}
          <Seg options={[{label: 'List with ticks', on: !settings.compactTags, onPress: () => change({compactTags: false})}, {label: 'Compact chips', on: settings.compactTags, onPress: () => change({compactTags: true})}]} />
          {sec('Tabs in the Filters panel', px(14))}
          <View style={{flexDirection: 'row', flexWrap: 'wrap'}}>
            {tabs.map((k, i) => (
              <View key={k} style={{flexDirection: 'row', alignItems: 'center', marginRight: px(6), marginBottom: px(6)}}>
                {i > 0 ? <Pressable onPress={() => up(k)} hitSlop={px(6)} accessibilityLabel={`Move ${KIND_NAMES[k]} earlier`}><Icon name="back" size={px(18)} /></Pressable> : null}
                <Pill toggle small active label={KIND_SHORT[k]} onPress={() => flip(k)} />
              </View>
            ))}
            {rest.map(k => <Pill toggle small key={k} label={KIND_SHORT[k]} onPress={() => flip(k)} />)}
          </View>
          <Text style={[st.small, {marginTop: px(2)}]}>Tap to show or hide a tab; the arrow moves it earlier. Fandom, Ship, Character and Rating come from AO3 works.</Text>
          {sec('Quick filters on the Library page', px(14))}
          <Text style={st.small}>One tap away, above your books. Tap one to remove it; add from the ones you filter by most.</Text>
          <View style={[st.pillWrap, {marginTop: px(6)}]}>
            {settings.quick.map(k => <Pill toggle small active key={k} label={keyLabel(k)} onPress={() => change({quick: settings.quick.filter(x => x !== k)})} />)}
            {!settings.quick.length ? <Text style={st.small}>None yet.</Text> : null}
          </View>
          {often.length ? (
            <View style={[st.pillWrap, {marginTop: px(4)}]}>
              {often.map(k => <Pill small key={k} label={`+ ${keyLabel(k)}`} onPress={() => change({quick: [...settings.quick, k].slice(0, 6)})} />)}
            </View>
          ) : <Text style={[st.small, {marginTop: px(4)}]}>Filters you tap in the Filters panel show up here to add.</Text>}
          {foot}
        </View>
      </ModalCard>
    );
  }
  if (page === 'ao3') {
    const keep = settings.ao3Keep;
    const k = (id: keyof Settings['ao3Keep'], label: string) => <TriRow label={label} state={keep[id] ? 1 : 0} onPress={() => change({ao3Keep: {...keep, [id]: !keep[id]}})} />;
    const choice = (on: boolean, title: string, text: string, pick: () => void) => (
      <Pressable onPress={pick} style={[st.dChoice, on && st.dChoiceOn]} accessibilityRole="button" accessibilityLabel={title}>
        <View style={[st.dRadio, on && st.dRadioOn]} />
        <View style={{flex: 1}}><Text style={st.rowTitle}>{title}</Text><Text style={[st.small, {marginTop: px(2)}]}>{text}</Text></View>
      </Pressable>
    );
    return (
      <ModalCard onOutside={back}>
        <CardHeader title="Fanfiction (AO3)" onBack={back} onClose={onClose} />
        <View style={[st.pad, {flex: 1}]}>
          <Text style={st.small}>{ao3Count ? `PurrinkShelf found ${ao3Count} AO3 download${ao3Count === 1 ? '' : 's'}: it reads their fandom, ships, characters, rating, warnings, tags, words and chapters by itself.` : 'EPUBs downloaded from Archive of Our Own are found by themselves: their fandom, ships, characters, rating, warnings and tags are read from the first page.'}</Text>
          {sec('How should they sit with your books?', px(14))}
          {choice(settings.ao3 !== 'separate', 'Together', 'One library. AO3 tags join your genres and tags.', () => change({ao3: 'together'}))}
          {choice(settings.ao3 === 'separate', 'Separate AO3 library', "Books and AO3 switch above the list, with AO3-style filters, so the many tags don't crowd your novels.", () => change({ao3: 'separate'}))}
          {sec('Which AO3 tags to keep', px(14))}
          {k('fandom', 'Fandom, ship and character')}
          {k('rating', 'Rating and warnings')}
          {k('tags', 'Additional tags')}
          {k('hideSingles', 'Hide fandoms, ships and characters with only 1 work')}
          {foot}
        </View>
      </ModalCard>
    );
  }
  if (page === 'calibre') {
    return (
      <ModalCard onOutside={back}>
        <CardHeader title="Calibre" onBack={back} onClose={onClose} />
        <View style={[st.pad, {flex: 1}]}>
          <Text style={st.small}>Keep titles, authors, descriptions, genres, tags, series and languages the same in Calibre and here. Calibre is on your computer, so a small helper there passes the details back and forth through your synced library folder.</Text>
          {sec('Sync', px(14))}
          <Text style={[st.rowTitle, {fontSize: px(17)}]}>{calibre.last ? `Last sync ${new Date(calibre.last).toLocaleString(undefined, {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'})}` : 'Not synced yet'}</Text>
          <Text style={st.small}>{`${calibre.waiting} waiting for your choice  ·  ${calibre.decided} decided (can still be changed)`}</Text>
          <View style={{flexDirection: 'row', marginTop: px(10)}}>
            <Btn dark icon="refresh" label="Check for changes" onPress={calibre.onSync} style={{marginRight: px(8)}} />
            <Btn icon="list" label="Changes from Calibre" onPress={calibre.onOpen} />
          </View>
          <View style={{flexDirection: 'row', alignItems: 'center', marginTop: px(14)}}>
            <View style={{flex: 1, marginRight: px(10)}}>
              <Text style={st.showTitle}>Send new books to Calibre</Text>
              <Text style={st.small}>Books here that Calibre doesn't have yet are added to it, with their details. Volumes become a series.</Text>
            </View>
            <Pill toggle label={settings.calibreAdd ? 'On' : 'Off'} active={settings.calibreAdd} width={px(84)} onPress={() => change({calibreAdd: !settings.calibreAdd})} />
          </View>
          {sec('Setting it up (once, on the computer)', px(18))}
          {['1. Download "purrinkshelf_calibre.py" from the PurrinkShelf GitHub page (tools › calibre).', '2. Run it with your Calibre library and your synced library folder, e.g. python purrinkshelf_calibre.py "C:\\Users\\you\\Calibre Library" "…\\Supernote\\Novels".', '3. It writes _Library Data/calibre.csv for PurrinkShelf, and puts your changes from here into Calibre (through calibredb, never by editing its database).', '4. Close Calibre while it runs. Run it again whenever you want to sync (new books from here are added on the run after PurrinkShelf has seen calibre.csv once).'].map(t => <Text key={t} style={[st.small, {color: BLACK, marginTop: px(4)}]}>{t}</Text>)}
          {foot}
        </View>
      </ModalCard>
    );
  }
  if (page === 'about') {
    const sec = (t: string) => <Text style={[st.section, st.showSection, {fontSize: px(19), marginTop: px(16)}]}>{t}</Text>;
    const line = (t: string) => <Text style={[st.small, {color: BLACK, fontSize: px(15), lineHeight: px(21), marginTop: px(4)}]}>{t}</Text>;
    return (
      <ModalCard onOutside={back}>
        <CardHeader title="About" onBack={back} onClose={onClose} />
        <View style={[st.pad, {flex: 1}]}>
          <View style={{flexDirection: 'row', alignItems: 'center', marginTop: px(4)}}>
            <Icon name="logo" size={px(52)} />
            <View style={{marginLeft: px(14), flex: 1}}>
              <Text style={[st.h2, {marginTop: 0, marginBottom: 0}]}>PurrinkShelf</Text>
              <Text style={st.small}>{`Version ${VERSION}`}</Text>
            </View>
          </View>
          {line("A library for the books on your Supernote. It's free; if you'd like to say thanks:")}
          <Text style={[st.small, {color: BLACK, fontSize: px(15), fontWeight: 'bold', marginTop: px(2)}]}>{`Ko-fi: ${SUPPORT}`}</Text>
          {sec('License')}
          {line('Free to use, but not open source.')}
          {line('You may: use it on your own devices, share the official release file for free with a link back, and change it for your own private use.')}
          {line("You may not, without the author's written permission: share changed versions, use its code, design or pictures in another project, or sell it.")}
          <View style={{flexDirection: 'row', marginTop: px(10)}}>
            <Btn small icon="text" label="Read the full license" onPress={() => { setLicPg(0); setPage('license'); }} />
          </View>
          {sec('Privacy')}
          {line('No internet: no accounts, ads or tracking, and nothing is uploaded. Your books are only read, never changed. Your details stay on this Supernote (in each library and in Document › PurrinkShelf).')}
          {sec('Made by')}
          {line(`Lynn-uwu. Designed and tested on a Nomad, and vibe-coded with Claude (an AI by Anthropic). Ideas and bug reports: ${SOURCE} › Issues.`)}
          {line('Built with React Native and sn-plugin-lib (both MIT licensed). Opening books follows supernote-plugin-research and supernote-dashboard.')}
        </View>
      </ModalCard>
    );
  }
  if (page === 'license') {
    // the LICENSE file, its line breaks undone so it wraps to the card; numbered points keep their own lines
    const paras = LICENSE_TEXT.split(/\n\s*\n/).map((p, i) => (i === 0 ? p.trim() : p.replace(/\n(?!\d+\. )\s*/g, ' ').trim())).filter(Boolean); // the title block keeps its lines
    const perLine = Math.floor((W - 2 * CARD_X - px(40)) / (px(15) * 0.43));
    const room = Math.floor((H - 2 * CARD_Y - TASK_H - px(64) * 2 - px(40)) / px(21));
    const pages: string[][] = [[]];
    let used = 0;
    for (const p of paras) {
      const n = p.split('\n').reduce((a, l) => a + wrapWords(l, perLine).length, 0) + 0.5; // + the gap after it
      if (used + n > room && pages[pages.length - 1].length) { pages.push([]); used = 0; }
      pages[pages.length - 1].push(p);
      used += n;
    }
    const pg = Math.min(licPg, pages.length - 1);
    return (
      <ModalCard onOutside={back}>
        <CardHeader title="License" onBack={back} onClose={onClose} />
        <View style={[st.pad, {flex: 1}]}>
          {pages[pg].map((p, i) => (
            <Text key={i} style={[st.small, {color: BLACK, fontSize: px(15), lineHeight: px(21), marginBottom: px(10)}, i === 0 && pg === 0 && {fontWeight: 'bold'}]}>{p}</Text>
          ))}
        </View>
        <View style={st.pager}>
          <IconBtn name="back" label="Previous page" disabled={pg <= 0} onPress={() => setLicPg(pg - 1)} />
          <Text style={st.pageText}>{`${pg + 1} / ${pages.length}`}</Text>
          <IconBtn name="forward" label="Next page" disabled={pg >= pages.length - 1} onPress={() => setLicPg(pg + 1)} />
        </View>
      </ModalCard>
    );
  }
  if (page === 'look') {
    const choice = (on: boolean, title: string, text: string, pick: () => void, pic?: React.ReactNode) => (
      <Pressable onPress={pick} style={[st.dChoice, on && st.dChoiceOn, {alignItems: 'center'}]} accessibilityRole="button" accessibilityLabel={title}>
        <View style={[st.dRadio, on && st.dRadioOn, {marginTop: 0}]} />
        <View style={{flex: 1}}>
          <Text style={st.rowTitle}>{title}</Text>
          <Text style={[st.small, {marginTop: px(2)}]}>{text}</Text>
        </View>
        {pic}
      </Pressable>
    );
    return (
      <ModalCard onOutside={back}>
        <CardHeader title="Appearance" onBack={back} onClose={onClose} />
        <View style={[st.pad, {flex: 1}]}>
          <Text style={[st.small, {marginBottom: px(12)}]}>How PurrinkShelf looks. Your books and details stay the same.</Text>
          {choice(settings.look !== 'drawn', 'Original', 'Clean, straight lines.', () => change({look: 'plain', cats: false}))}
          {choice(settings.look === 'drawn', 'Cats', 'Hand-drawn lines, cat toggles, paw prints on notes and little cats around the pages.', () => change({look: 'drawn', cats: true}), <CatImg name="loaf" w={px(70)} style={{marginLeft: px(10)}} />)}
          <View style={{flex: 1}} />
          <Text style={[st.small, {marginBottom: px(4), textAlign: 'center', color: '#666666'}]}>Changes apply straight away.</Text>
        </View>
      </ModalCard>
    );
  }
  if (page === 'show') {
    const row = (title: string, text: string, on: boolean, flip: () => void, extra?: React.ReactNode) => (
      <View style={st.showRow} key={title}>
        <View style={{flex: 1, marginRight: px(12)}}>
          <Text style={st.showTitle}>{title}</Text>
          <Text style={[st.small, {marginTop: px(3)}]}>{text}</Text>
          {on && extra ? extra : null}
        </View>
        <Pill toggle label={on ? 'On' : 'Off'} active={on} onPress={flip} width={px(84)} />
      </View>
    );
    const prof = (id: keyof Settings['profile']) => [settings.profile[id], () => change({profile: {...settings.profile, [id]: !settings.profile[id]}})] as const;
    return (
      <ModalCard onOutside={back}>
        <CardHeader title="Show and hide" onBack={back} onClose={onClose} />
        <View style={[st.pad, {flex: 1}]}>
          <Text style={[st.small, {marginBottom: px(4)}]}>Off hides a part from view. Nothing is deleted: turn it on again and it's all back.</Text>
          <Text style={[st.section, st.showSection, {marginTop: px(14)}]}>Profile page</Text>
          {row('Reading goal', 'How many books you want to finish this year, and how far along you are.', ...prof('goal'), (
            <View style={{flexDirection: 'row', alignItems: 'center', marginTop: px(6)}}>
              <Text style={[st.small, {color: BLACK, marginRight: px(10)}]}>{`Books in ${new Date().getFullYear()}`}</Text>
              <IconBtn name="back" label="Fewer" disabled={settings.goal <= 1} onPress={() => change({goal: Math.max(1, (settings.goal || 12) - 1)})} size={px(42)} />
              <Text style={[st.rowTitle, {width: px(54), textAlign: 'center'}]}>{settings.goal || 12}</Text>
              <IconBtn name="forward" label="More" onPress={() => change({goal: (settings.goal || 12) + 1})} size={px(42)} />
            </View>
          ))}
          {row('Finished by month', 'A chart of the books you finished in each of the last 12 months.', ...prof('chart'))}
          {row('Time spent reading', 'About how many hours you read this year, from the length of finished books.', ...prof('time'))}
          {row('Reading days', 'How many days in a row you opened a book, and your longest run.', ...prof('streak'))}
          {row('Top genres', 'The genres you read the most.', ...prof('genres'))}
          <Text style={[st.section, st.showSection, {marginTop: px(26)}]}>Book pages</Text>
          {row('Reading time', "A book's number of words and about how long it takes to read.", settings.length, () => change({length: !settings.length}))}
          {row('Content warnings', 'Warnings such as violence. Off hides them on book pages and in the filters.', settings.warnings, () => change({warnings: !settings.warnings}))}
          {row('Author from the file name', 'For "Title - Author" files, the part after the dash becomes the author.', settings.dashAuthor !== false, () => change({dashAuthor: settings.dashAuthor === false}))}
          <View style={{flex: 1}} />
          <Text style={[st.small, {marginBottom: px(4), textAlign: 'center', color: '#666666'}]}>Changes apply straight away.</Text>
        </View>
      </ModalCard>
    );
  }
  return (
    <ModalCard onOutside={onClose}>
      <CardHeader title="Settings" onBack={onClose} onClose={onClose} />
      <View style={[st.pad, {flex: 1}]}>
        {libs.length > 1 ? (
          <>
            <Text style={st.section}>Library</Text>
            <View style={st.pillWrap}>
              {libs.map(l => <Pill toggle key={l.path} label={l.name} active={l.path === lib?.path} onPress={() => onLib(l)} />)}
            </View>
          </>
        ) : null}
        <View style={{flexDirection: 'row', marginTop: px(16)}}>
          <Tile label="Turn pages  ·  or scroll">
            <Seg
              options={[
                {label: <Icon name="pages" size={px(30)} />, on: settings.paging === 'arrows', onPress: () => change({paging: 'arrows'})},
                {label: <Icon name="scroll" size={px(30)} />, on: settings.paging === 'scroll', onPress: () => change({paging: 'scroll'})},
              ]}
            />
          </Tile>
          <Tile label="Library view">{view('libraryGrid')}</Tile>
          <Tile label="Volumes view">{view('volumeGrid')}</Tile>
        </View>

        <View style={{flexDirection: 'row', marginTop: px(18)}}>
          <RoundBtn label="Data and storage" onPress={onLibraries}>
            <Icon name="database" size={px(30)} />
          </RoundBtn>
          <RoundBtn label="Appearance" note={settings.look === 'drawn' ? 'Cats' : 'Original'} onPress={() => setPage('look')}>
            <Image source={CAT_IMG.paw} style={{width: px(30), height: px(30)}} resizeMode="contain" />
          </RoundBtn>
          <RoundBtn label="Show and hide" note="Profile, book pages" onPress={() => setPage('show')}>
            <Icon name="eye" size={px(30)} />
          </RoundBtn>
          <RoundBtn label="Permissions" note={permNote} onPress={onPerms}>
            <Icon name="save" size={px(30)} />
          </RoundBtn>
        </View>
        <View style={{flexDirection: 'row', marginTop: px(12)}}>
          <RoundBtn label="Clear searches" note={`${counts.searches} saved`} onPress={onClearSearches} dim={!counts.searches}>
            <Icon name="search" size={px(30)} />
          </RoundBtn>
          <RoundBtn label="Clear history" note={`${counts.recent} recent`} onPress={onClearHistory} dim={!counts.recent}>
            <Icon name="clock" size={px(30)} />
          </RoundBtn>
          <RoundBtn label="Activity" note={`${activityCount} message${activityCount === 1 ? '' : 's'}`} onPress={onActivity}>
            <Icon name="list" size={px(30)} />
          </RoundBtn>
          <RoundBtn label="How to use" onPress={onHelp}>
            <Icon name="help" size={px(30)} />
          </RoundBtn>
        </View>
        <View style={{flexDirection: 'row', marginTop: px(12)}}>
          <RoundBtn label="Book pages" note={settings.bookFirst === 'chapters' ? 'Chapters first' : settings.bookFirst === 'started' ? 'Once started' : 'Description first'} onPress={() => setPage('book')}>
            <Icon name="pages" size={px(30)} />
          </RoundBtn>
          <RoundBtn label="Filters" note={settings.filterOrder === 'count' ? 'Most books' : settings.filterOrder === 'tapped' ? 'Most tapped' : 'A–Z'} onPress={() => setPage('filters')}>
            <Icon name="filter" size={px(30)} />
          </RoundBtn>
          <RoundBtn label="Fanfiction (AO3)" note={settings.ao3 === 'separate' ? 'Separate' : 'Together'} onPress={() => setPage('ao3')}>
            <Icon name="layers" size={px(30)} />
          </RoundBtn>
          <RoundBtn label="Calibre" note={calibre.waiting ? `${calibre.waiting} to choose` : calibre.last ? 'Synced' : 'Not set up'} onPress={() => setPage('calibre')}>
            <Icon name="refresh" size={px(30)} />
          </RoundBtn>
        </View>
        <View style={{flex: 1}} />
        <Pressable onPress={() => setPage('about')} style={st.aboutLink} accessibilityRole="button" accessibilityLabel="About, license and privacy">
          <Icon name="logo" size={px(26)} />
          <Text style={[st.rowTitle, {fontSize: px(16), marginLeft: px(10), flex: 1}]}>{`PurrinkShelf ${VERSION}`}</Text>
          <Text style={[st.small, {marginRight: px(6)}]}>About, license and privacy</Text>
          <Icon name="forward" size={px(20)} />
        </Pressable>
        <Text style={[st.small, {marginTop: px(10), marginBottom: px(4), textAlign: 'center', color: '#666666'}]}>Changes apply straight away.</Text>
      </View>
    </ModalCard>
  );
}


// ---------- library sheet: Filter, Category, Tags, Sort, Display (like Mihon) ----------
type SheetTab = 'filter' | 'category' | 'tags' | 'sort' | 'display';
const SORT_WORDS: {[k in SortBy]: [string, string]} = {
  title: ['A → Z', 'Z → A'],
  read: ['Not read first', 'Read most recently first'],
  added: ['Oldest first', 'Newest first'],
  vols: ['Fewest first', 'Most first'],
  category: ['A → Z', 'Z → A'],
  author: ['A → Z', 'Z → A'],
  rating: ['Lowest first', 'Highest first'],
};
const FLAGS: {k: string; label: string}[] = [
  {k: 'f:unread', label: 'Not read yet'},
  {k: 'f:started', label: 'Started'},
  {k: 'f:bookmarked', label: 'Bookmarked'},
  {k: 'f:new', label: 'New'},
  {k: 'f:fav', label: 'Favourite'},
  {k: 'f:inprogress', label: 'In progress'},
  {k: 'f:finished', label: 'Finished by me'},
  {k: 'f:rated', label: 'Rated by me'},
  {k: 'f:dup', label: 'Possible duplicate'},
  {k: 'f:notes', label: 'Has notes'},
  {k: 'f:completed', label: 'Completed'},
  {k: 'f:translated', label: 'Completely translated'},
  {k: 'f:series', label: 'Several volumes'},
  {k: 'f:needs', label: 'Needs details'},
  {k: 'f:missing', label: 'Missing link'},
  {k: 'f:ebook', label: 'E-book'},
  {k: 'f:paper', label: 'Paper book'},
  {k: 'f:loan', label: 'Lent or borrowed'},
];
function TriRow({label, count, state, onPress}: {label: string; count?: number; state: 0 | 1 | -1; onPress: () => void}) {
  return (
    <Pressable onPress={onPress} style={st.triRow} hitSlop={px(2)} accessibilityLabel={label}>
      <View style={[st.triBox, state === 1 && st.btnDark, state === -1 && {borderStyle: 'dashed'}]}>
        {state === 1 ? <Icon name="check" size={px(22)} color="#ffffff" /> : state === -1 ? <Icon name="close" size={px(20)} /> : null}
      </View>
      <Text style={[st.triLabel, state === -1 && {textDecorationLine: 'line-through'}, count === 0 && state === 0 && {color: '#999999'}]} numberOfLines={1}>{label}</Text>
      {count !== undefined ? <Text style={st.fCount}>{count}</Text> : null}
    </Pressable>
  );
}
function LibrarySheet(props: {
  only?: SheetTab[];
  tab: SheetTab;
  setTab: (t: SheetTab) => void;
  onClose: () => void;
  tags: TagState;
  setTags: (t: TagState) => void;
  mode: 'all' | 'any';
  setMode: (m: 'all' | 'any') => void;
  count: (k: string) => number;
  hasMissing: boolean;
  cats: string[];
  genres: string[];
  tagNames: string[];
  settings: Settings;
  change: (p: Partial<Settings>) => void;
  shown: number;
}) {
  const {only, tab, setTab, onClose, tags, setTags, mode, setMode, count, hasMissing, cats, genres, tagNames, settings, change, shown} = props;
  const [kind, setKind] = useState<'g' | 't'>('g');
  const [pg, setPg] = useState(0);
  useEffect(() => setPg(0), [tab, kind]);
  const cycle = (k: string) => {
    const n = {...tags};
    if (!n[k]) n[k] = 1;
    else if (n[k] === 1) n[k] = -1;
    else delete n[k];
    setTags(n);
  };
  const clearOf = (prefix: string[]) => {
    const n = {...tags};
    Object.keys(n).forEach(k => prefix.some(p => k.startsWith(p)) && delete n[k]);
    setTags(n);
  };
  const ROWS = 9;
  const paged = (rows: React.ReactNode[], empty: string) => {
    const pages = Math.max(1, Math.ceil(rows.length / ROWS));
    const p = Math.min(pg, pages - 1);
    return (
      <>
        <View style={{height: ROWS * px(50)}}>{rows.length ? rows.slice(p * ROWS, (p + 1) * ROWS) : <Text style={[st.small, {marginTop: px(10)}]}>{empty}</Text>}</View>
        {pages > 1 ? <Arrows page={p} pages={pages} onPage={setPg} /> : <View style={{height: px(46)}} />}
      </>
    );
  };
  const matchRow = (
    <View style={[st.modeRow, {justifyContent: 'space-between'}]}>
      <View style={{flexDirection: 'row', alignItems: 'center'}}>
        <Text style={st.small}>Match </Text>
        <Pill toggle small label="All" active={mode === 'all'} onPress={() => setMode('all')} />
        <Pill toggle small label="Any" active={mode === 'any'} onPress={() => setMode('any')} />
      </View>
      <Text style={st.hint}>Tap: include  ·  again: exclude</Text>
    </View>
  );
  const allTabs: {t: SheetTab; label: string}[] = [
    {t: 'filter', label: 'Filter'},
    {t: 'category', label: 'Category'},
    {t: 'tags', label: 'Tags'},
    {t: 'sort', label: 'Sort'},
    {t: 'display', label: 'Display'},
  ];
  const tabs = allTabs.filter(x => !only || only.includes(x.t));
  const on = (prefix: string) => Object.keys(tags).filter(k => k.startsWith(prefix)).length;
  let body: React.ReactNode = null;
  if (tab === 'filter') {
    body = paged(
      FLAGS.filter(f => f.k !== 'f:missing' || hasMissing || tags[f.k]).map(f => <TriRow key={f.k} label={f.label} count={count(f.k)} state={tags[f.k] || 0} onPress={() => cycle(f.k)} />),
      '',
    );
  } else if (tab === 'category') {
    body = (
      <>
        {matchRow}
        {paged(cats.map(c => <TriRow key={c} label={c} count={count('c:' + c)} state={tags['c:' + c] || 0} onPress={() => cycle('c:' + c)} />), 'No categories yet. They come from your folder names, or add them in a book\'s Edit page.')}
      </>
    );
  } else if (tab === 'tags') {
    const names = kind === 'g' ? genres : tagNames;
    body = (
      <>
        <View style={{flexDirection: 'row', alignItems: 'center'}}>
          <View style={[st.kindTabs, {flex: 1, marginTop: 0}]}>
            {(['g', 't'] as const).map(k => (
              <Pressable key={k} onPress={() => setKind(k)} style={[st.kindTab, kind === k && st.btnDark]}>
                <Text style={[st.kindTabText, kind === k && {color: '#ffffff'}]}>{k === 'g' ? `Genre${on('g:') ? ` (${on('g:')})` : ''}` : `Tags${on('t:') ? ` (${on('t:')})` : ''}`}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        {matchRow}
        {paged(names.map(n => <TriRow key={n} label={n} count={count(`${kind}:${n}`)} state={tags[`${kind}:${n}`] || 0} onPress={() => cycle(`${kind}:${n}`)} />), `No ${kind === 'g' ? 'genres' : 'tags'} yet. Open a book and tap Edit to add some.`)}
      </>
    );
  } else if (tab === 'sort') {
    const opts: {by: SortBy; label: string}[] = [
      {by: 'title', label: 'Title'},
      {by: 'read', label: 'Last read'},
      {by: 'added', label: 'Date added'},
      {by: 'vols', label: 'Number of volumes'},
      {by: 'category', label: 'Category'},
      {by: 'author', label: 'Author'},
      {by: 'rating', label: 'Your rating'},
    ];
    body = (
      <View style={{height: ROWS * px(50) + px(46)}}>
        {opts.map(o => {
          const cur = settings.sort.by === o.by;
          return (
            <Pressable key={o.by} style={st.triRow} onPress={() => change({sort: {by: o.by, asc: cur ? !settings.sort.asc : o.by === 'title' || o.by === 'category' || o.by === 'author'}})} accessibilityLabel={`Sort by ${o.label}`}>
              <View style={[st.triBox, {borderWidth: 0}]}>{cur ? <Icon name={settings.sort.asc ? 'up' : 'down'} size={px(24)} /> : null}</View>
              <Text style={[st.triLabel, cur && {fontWeight: 'bold'}]}>{o.label}</Text>
              {cur ? <Text style={st.fCount}>{SORT_WORDS[o.by][settings.sort.asc ? 0 : 1]}</Text> : null}
            </Pressable>
          );
        })}
        <Text style={[st.hint, {marginTop: px(10)}]}>Tap the chosen one again to reverse it.</Text>
      </View>
    );
  } else {
    const b = settings.badges;
    const view = settings.libFolders ? 'folders' : settings.libraryGrid ? 'grid' : 'list';
    body = (
      <View style={{height: ROWS * px(50) + px(46)}}>
        <Text style={st.section}>Layout</Text>
        <Seg
          options={[
            {label: <MiniIcon kind="list" on={view === 'list'} />, on: view === 'list', onPress: () => change({libraryGrid: false, libFolders: false})},
            {label: <MiniIcon kind="grid" on={view === 'grid'} />, on: view === 'grid', onPress: () => change({libraryGrid: true, libFolders: false})},
            {label: <View style={{opacity: view === 'folders' ? 1 : 0.5}}><Icon name="folder" size={px(28)} /></View>, on: view === 'folders', onPress: () => change({libFolders: true})},
          ]}
        />
        <Text style={st.tileLabel}>List  ·  Covers  ·  Folders (combine books into series)</Text>
        <Text style={[st.section, {marginTop: px(16)}]}>Show on books</Text>
        <TriRow label="NEW label" state={b.newBadge ? 1 : 0} onPress={() => change({badges: {...b, newBadge: !b.newBadge}})} />
        <TriRow label="Number of volumes" state={b.vols ? 1 : 0} onPress={() => change({badges: {...b, vols: !b.vols}})} />
        <TriRow label="Number of notes" state={b.notes ? 1 : 0} onPress={() => change({badges: {...b, notes: !b.notes}})} />
      </View>
    );
  }
  const cleared = tab === 'filter' ? on('f:') : tab === 'category' ? on('c:') : tab === 'tags' ? on('g:') + on('t:') : 0;
  return (
    <View style={st.sheetWrap}>
      <Pressable style={{flex: 1}} onPress={onClose} accessibilityLabel="Close" />
      <View style={st.sheet}>
        <Pressable onPress={onClose} hitSlop={px(12)} style={{alignItems: 'center'}}>
          <View style={st.handle} />
        </Pressable>
        <View style={st.sheetTabs}>
          {tabs.map(x => {
            const n = x.t === 'filter' ? on('f:') : x.t === 'category' ? on('c:') : x.t === 'tags' ? on('g:') + on('t:') : 0;
            return (
              <Pressable key={x.t} onPress={() => setTab(x.t)} style={[st.sheetTab, tab === x.t && st.sheetTabOn]} accessibilityLabel={x.label}>
                <Text style={[st.sheetTabText, tab === x.t && {fontWeight: 'bold'}]}>{x.label + (n ? ` ${n}` : '')}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={{marginTop: px(10)}}>{body}</View>
        <View style={{flexDirection: 'row', alignItems: 'center', marginTop: px(8)}}>
          {cleared ? <Btn small icon="close" label="Clear" onPress={() => clearOf(tab === 'filter' ? ['f:'] : tab === 'category' ? ['c:'] : ['g:', 't:'])} style={{marginRight: px(10)}} /> : null}
          <Btn dark icon="check" label={`Show ${shown} book${shown === 1 ? '' : 's'}`} onPress={onClose} style={{flex: 1}} />
        </View>
      </View>
    </View>
  );
}


// ---------- the category picker at the top of the library ----------
function CategorySheet({tree, total, current, onPick, onClose, title = 'Category', allLabel = 'All', even}: {
  even?: boolean; // split into two equal columns (a flat list)
  title?: string;
  allLabel?: string;
  tree: {name: string; depth: number; count: number; label?: string}[];
  total: number;
  current: string | null;
  onPick: (c: string | null) => void;
  libs?: Lib[];
  lib?: Lib | null;
  onLib?: (l: Lib) => void;
  onClose: () => void;
}) {
  const rows: {name: string | null; depth: number; count: number; label?: string}[] = [{name: null, depth: 0, count: total}, ...tree];
  // a category and its sub-categories stay together; a second column only when one is full
  const perCol = even ? Math.min(9, Math.max(1, Math.ceil((tree.length + 1) / 2))) : 9;
  const blocks: (typeof rows)[] = [];
  rows.forEach(r => (r.depth === 0 || !blocks.length ? blocks.push([r]) : blocks[blocks.length - 1].push(r)));
  const columns: (typeof rows)[] = [[]];
  for (const bl of blocks) {
    let cur = columns[columns.length - 1];
    if (cur.length && cur.length + bl.length > perCol) columns.push((cur = []));
    for (const r of bl) {
      if (cur.length >= perCol) columns.push((cur = []));
      cur.push(r);
    }
  }
  const pages = Math.max(1, Math.ceil(columns.length / 2));
  const start = Math.max(0, Math.floor(columns.findIndex(c => c.some(r => r.name === current)) / 2));
  const [pg, setPg] = useState(start);
  const p = Math.min(pg, pages - 1);
  const left = columns[p * 2] || [];
  const right = columns[p * 2 + 1] || [];
  const col = (list: typeof rows) => (
    <View style={{flex: 1}}>
      {list.map(r => {
        const on = r.name === current;
        return (
          <Pressable key={r.name || '*'} onPress={() => onPick(r.name)} style={[st.catRow, {paddingLeft: px(10) + r.depth * px(18)}, on && st.btnDark]} accessibilityLabel={r.label || r.name || allLabel}>
            {r.depth ? <Text style={[st.small, {marginRight: px(4)}, on && {color: '#ffffff'}]}>└</Text> : null}
            <Text style={[st.catName, {fontSize: px(18)}, r.depth > 0 && {fontWeight: 'normal'}, on && {color: '#ffffff'}]} numberOfLines={1}>{r.label || r.name || allLabel}</Text>
            <Text style={[st.fCount, on && {color: '#ffffff'}]}>{r.count}</Text>
          </Pressable>
        );
      })}
    </View>
  );
  // drops down from the title; everything else is dimmed, tap there to close
  return (
    <View style={st.dropWrap}>
      <View style={st.drop}>
        <View style={{flexDirection: 'row', height: Math.max(left.length, right.length) * px(52)}}>
          {col(left)}
          <View style={{width: px(10)}} />
          {right.length ? col(right) : <View style={{flex: 1}} />}
        </View>
        {pages > 1 ? <Arrows page={p} pages={pages} onPage={setPg} /> : null}
      </View>
      <Pressable style={{flex: 1}} onPress={onClose} accessibilityLabel={`Close ${title.toLowerCase()} list`} />
    </View>
  );
}

// ---------- collection editor ----------
function CollectionEditor({start, values, count, onSave, onCancel, onDelete, onPickPicture}: {
  onPickPicture: () => Promise<string | null>;
  start: Coll | null;
  values: (f: RuleField) => string[];
  count: (c: Coll) => number;
  onSave: (c: Coll) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [c, setC] = useState<Coll>(start || {id: Date.now().toString(36), name: '', rules: [], match: 'all', add: [], remove: []});
  const [pick, setPick] = useState<{title: string; options: string[]; onPick: (v: string) => void; typed?: boolean; row: number; current?: string} | null>(null);
  const rowsY = useRef(0);
  const rowY = useRef<{[i: number]: number}>({});
  const [typed, setTyped] = useState('');
  const [sure, setSure] = useState(false);
  const setRule = (i: number, r: Partial<Rule>) => setC({...c, rules: c.rules.map((x, j) => (j === i ? {...x, ...r} : x))});
  const fieldName = (f: RuleField) => RULE_FIELDS.find(x => x.id === f)?.label || f;
  const n = count(c);
  const openField = (i: number) => setPick({row: i, title: 'Look at', current: fieldName(c.rules[i].field), options: RULE_FIELDS.map(x => x.label), onPick: v => setRule(i, {field: RULE_FIELDS.find(x => x.label === v)!.id, value: ''})});
  const openValue = (i: number) => {
    const r = c.rules[i];
    setPick(r.field === 'title'
      ? {row: i, title: 'Words in the title', options: [], typed: true, onPick: v => setRule(i, {value: v})}
      : {row: i, title: fieldName(r.field), current: r.value, options: values(r.field), typed: r.field !== 'status' && r.field !== 'fav' && r.field !== 'library', onPick: v => setRule(i, {value: v})});
  };
  const ruleRow = (r: Rule, i: number, open?: 'field' | 'value') => (
    <View style={st.ruleRow}>
      <Pressable style={[st.ruleBit, open === 'field' && st.ruleOpen]} onPress={() => (open ? setPick(null) : openField(i))} accessibilityLabel="Rule field">
        <Text style={st.ruleText} numberOfLines={1}>{fieldName(r.field)}</Text>
        <Icon name={open === 'field' ? 'up' : 'down'} size={px(18)} />
      </Pressable>
      <Pressable style={[st.ruleBit, r.op === 'not' && st.btnDark]} onPress={() => setRule(i, {op: r.op === 'has' ? 'not' : 'has'})} accessibilityLabel="Include or exclude">
        <Text style={[st.ruleText, r.op === 'not' && {color: '#ffffff'}]}>{r.field === 'title' ? (r.op === 'has' ? 'has' : "doesn't have") : r.op === 'has' ? 'is' : 'is not'}</Text>
      </Pressable>
      <Pressable style={[st.ruleBit, {flex: 1}, open === 'value' && st.ruleOpen]} onPress={() => (open ? setPick(null) : openValue(i))} accessibilityLabel="Rule value">
        <Text style={[st.ruleText, !r.value && {color: '#888888'}]} numberOfLines={1}>{r.value || 'choose…'}</Text>
        <Icon name={open === 'value' ? 'up' : 'down'} size={px(18)} />
      </Pressable>
      <IconBtn name="close" label="Remove rule" onPress={() => { setPick(null); setC({...c, rules: c.rules.filter((_, j) => j !== i)}); }} size={px(42)} style={{marginLeft: px(6)}} />
    </View>
  );
  return (
    <>
      <Header title={start ? 'Edit collection' : 'New collection'} left="Back" onLeft={onCancel} />
      <View style={{flex: 1}}>
      <View style={[st.pad, {flex: 1}]}>
        {!start ? (
          <>
            <Text style={st.small}>Start from:</Text>
            <View style={st.pillWrap}>
              {COLLECTION_TEMPLATES.map(t => <Pill key={t.id} label={t.name} onPress={() => setC({...t, id: Date.now().toString(36), add: [], remove: []})} />)}
            </View>
          </>
        ) : null}
        <View style={{flexDirection: 'row', alignItems: 'flex-end'}}>
          <View style={{flex: 1}}>
            <Text style={st.label}>Name</Text>
            <TextInput style={[st.input, {marginBottom: 0}]} value={c.name} onChangeText={t => setC({...c, name: t})} placeholder="e.g. Cosy reads, To reread, Book club" />
          </View>
          <Pressable onPress={async () => { const p = await onPickPicture(); if (p) setC({...c, cover: p}); }} style={[st.collPic, {marginLeft: px(12)}]} accessibilityLabel="Choose a picture">
            {c.cover ? <Image source={{uri: c.cover.startsWith('/') ? 'file://' + c.cover : c.cover}} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <Icon name="image" size={px(30)} />}
          </Pressable>
        </View>
        <View style={{flexDirection: 'row', alignItems: 'center', marginTop: px(6)}}>
          <Text style={[st.small, {flex: 1}]}>{`Picture (tap the box): ${SIZE_COLL}. Without one, the first book covers are shown.`}</Text>
          {c.cover ? <Btn small icon="close" label="No picture" onPress={() => setC({...c, cover: undefined})} style={{marginLeft: px(8)}} /> : null}
        </View>
        <View style={[st.dataHead, {marginTop: px(16)}]}>
          <Text style={st.dataTitle}>Add books by themselves when</Text>
        </View>
        {c.rules.length > 1 ? (
          <View style={st.modeRow}>
            <Pill toggle label="all of these fit" active={c.match === 'all'} onPress={() => setC({...c, match: 'all'})} />
            <Pill toggle label="any of these fits" active={c.match === 'any'} onPress={() => setC({...c, match: 'any'})} />
          </View>
        ) : null}
        <View onLayout={e => (rowsY.current = e.nativeEvent.layout.y)}>
          {c.rules.map((r, i) => (
            <View key={i} onLayout={e => (rowY.current[i] = e.nativeEvent.layout.y)}>{ruleRow(r, i)}</View>
          ))}
        </View>
        <Btn small icon="plus" label="Add a rule" onPress={() => setC({...c, rules: [...c.rules, {field: 'genre', op: 'has', value: ''}]})} style={{marginTop: px(6)}} />
        <Text style={[st.small, {marginTop: px(10)}]}>{c.rules.length ? `${n} book${n === 1 ? '' : 's'} in it now${c.add.length ? ` (${c.add.length} added by hand)` : ''}. Rules keep it up to date by themselves.` : 'No rules: only books you add from a book page.'}</Text>
        <View style={{flex: 1}} />
        <Btn dark icon="check" label="Save collection" onPress={() => c.name.trim() && onSave({...c, name: c.name.trim(), rules: c.rules.filter(r => r.value)})} style={!c.name.trim() ? st.dim : undefined} />
        {onDelete ? (
          sure ? (
            <View style={{flexDirection: 'row', marginTop: px(10)}}>
              <Btn small dark icon="trash" label="Delete this collection" onPress={onDelete} style={{flex: 1}} />
              <IconBtn name="close" label="Keep it" onPress={() => setSure(false)} style={{marginLeft: px(8)}} />
            </View>
          ) : (
            <Btn small icon="trash" label="Delete collection (books stay)" onPress={() => setSure(true)} style={{marginTop: px(10)}} />
          )
        ) : null}
      </View>
      {pick && c.rules[pick.row] ? (
        // drops down under the rule; everything else is dimmed (tap there to close)
        <View style={StyleSheet.absoluteFill}>
          <Pressable style={[StyleSheet.absoluteFill, {backgroundColor: 'rgba(0,0,0,0.3)'}]} onPress={() => setPick(null)} accessibilityLabel="Close the list" />
          <View style={{position: 'absolute', left: 0, right: 0, top: rowsY.current + (rowY.current[pick.row] || 0) - px(6), paddingHorizontal: px(10)}}>
            <View style={st.ruleDrop}>
              {ruleRow(c.rules[pick.row], pick.row, pick.title === 'Look at' ? 'field' : 'value')}
              {pick.typed ? (
                <View style={{flexDirection: 'row', alignItems: 'center', marginTop: px(4)}}>
                  <TextInput style={[st.input, {flex: 1, marginBottom: 0}]} value={typed} onChangeText={setTyped} placeholder={pick.options.length ? 'Or type a new one' : 'Type the words'} />
                  <IconBtn dark name="check" label="Use this" onPress={() => { if (typed.trim()) { pick.onPick(typed.trim()); setTyped(''); setPick(null); } }} style={{marginLeft: px(8)}} />
                </View>
              ) : null}
              {pick.options.length ? (
                <View style={[st.pillWrap, {marginTop: px(8)}]}>
                  {pick.options.slice(0, 48).map(o => <Pill toggle key={o} label={o} active={o === pick.current} onPress={() => { pick.onPick(o); setPick(null); }} />)}
                </View>
              ) : null}
            </View>
          </View>
        </View>
      ) : null}
      </View>
    </>
  );
}

// ---------- leave folders or files out of a library ----------
function ExcludePage({lib, path, onGo, setExclude, onDone}: {lib: Lib; path: string; onGo: (p: string) => void; setExclude: (ex: string[]) => void; onDone: () => void}) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [pg, setPg] = useState(0);
  const ex = lib.exclude || [];
  useEffect(() => {
    setPg(0);
    listDir(path ? `${lib.path}/${path}` : lib.path).then(list =>
      setEntries(list.filter(e => !e.name.startsWith('.') && (e.isDir || /\.(epub|pdf|cbz|fb2|xps|mobi|txt)$/i.test(e.name))).sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name, undefined, {numeric: true}))),
    );
  }, [lib.path, path]);
  const rel = (e: Entry) => (path ? `${path}/${e.name}` : e.name);
  const hiddenAbove = path.split('/').some((_, i, a) => ex.includes(a.slice(0, i + 1).join('/')));
  const rowH = px(60);
  const per = Math.max(4, Math.floor((H - px(64) - px(150) - px(64) - px(80)) / rowH));
  const list = entries || [];
  const pages = Math.max(1, Math.ceil(list.length / per));
  const p = Math.min(pg, pages - 1);
  return (
    <>
      <Header title={`Leave out of ${lib.name}`} left="Back" onLeft={onDone} />
      <View style={[st.pad, {flex: 1, paddingBottom: 0}]}>
        <Text style={st.small}>{'Tap the eye to leave a folder or book out (for example a big folder you picked by accident). It stays left out after refreshing, and it is kept in the backup.'}</Text>
        <View style={[st.crumbBar, {paddingHorizontal: 0}]}>
          <IconBtn name="up" label="Up one folder" disabled={!path} onPress={() => onGo(path.split('/').slice(0, -1).join('/'))} size={px(42)} />
          <Text style={[st.small, {flex: 1, marginLeft: px(10), color: BLACK}]} numberOfLines={1}>{[lib.name, ...path.split('/').filter(Boolean)].join('  ›  ')}</Text>
          {ex.length ? <Btn small icon="eye" label={`Show all ${ex.length}`} onPress={() => setExclude([])} /> : null}
        </View>
        {hiddenAbove ? <Text style={[st.small, {marginVertical: px(6)}]}>A folder above this one is left out, so everything here is too.</Text> : null}
        {entries && !list.length ? <Text style={st.para}>Nothing here.</Text> : null}
        {list.slice(p * per, (p + 1) * per).map(e => {
          const off = ex.includes(rel(e));
          return (
            <View key={e.path} style={[st.folderRow, {height: rowH, flexDirection: 'row', alignItems: 'center'}, off && {opacity: 0.55}]}>
              <Pressable style={{flex: 1, flexDirection: 'row', alignItems: 'center'}} onPress={() => (e.isDir ? onGo(rel(e)) : setExclude(off ? ex.filter(x => x !== rel(e)) : [...ex, rel(e)]))} accessibilityLabel={e.isDir ? `Open ${e.name}` : e.name}>
                <Icon name={e.isDir ? 'folder' : 'new'} size={px(26)} />
                <Text style={[st.folderName, {flex: 1, marginLeft: px(12)}, off && {textDecorationLine: 'line-through'}]} numberOfLines={1}>{e.name}</Text>
                {off ? <Text style={[st.small, {marginRight: px(8)}]}>left out</Text> : null}
                {e.isDir ? <Icon name="forward" size={px(22)} /> : null}
              </Pressable>
              <IconBtn name={off ? 'hide' : 'eye'} dark={off} label={off ? `Show ${e.name}` : `Leave out ${e.name}`} onPress={() => setExclude(off ? ex.filter(x => x !== rel(e)) : [...ex, rel(e)])} style={{marginLeft: px(12)}} />
            </View>
          );
        })}
      </View>
      <View style={st.pager}>
        <IconBtn name="back" label="Previous page" disabled={p <= 0} onPress={() => setPg(p - 1)} />
        <Text style={st.pageText}>{`${p + 1} / ${pages}`}</Text>
        <IconBtn name="forward" label="Next page" disabled={p >= pages - 1} onPress={() => setPg(p + 1)} />
      </View>
      <View style={[st.pad, {paddingTop: 0}]}>
        <Btn dark icon="check" label="Done" onPress={onDone} />
      </View>
    </>
  );
}


// ---------- how to use: search the guides ----------
function HelpPage({q, setQ, onOpen}: {q: string; setQ: (q: string) => void; onOpen: (t: HelpTopic) => void}) {
  const [pg, setPg] = useState(0);
  const found = searchHelp(q);
  const rowH = px(86);
  const per = Math.max(3, Math.floor((H - px(64) - px(84) - px(64) - TASK_H - px(10)) / rowH));
  const pages = Math.max(1, Math.ceil(found.length / per));
  const p = Math.min(pg, pages - 1);
  return (
    <>
      <View style={[st.pad, {paddingBottom: px(6)}]}>
        <View style={st.helpSearch}>
          <Icon name="search" size={px(26)} />
          <TextInput style={st.helpInput} value={q} onChangeText={t => { setQ(t); setPg(0); }} placeholder="Search the guides, e.g. cover, backup, series" />
          {q ? <IconBtn bare name="close" label="Clear search" onPress={() => setQ('')} size={px(42)} /> : null}
        </View>
      </View>
      <View style={{flex: 1, paddingHorizontal: px(16)}}>
        {!found.length ? <Text style={st.para}>{`Nothing about "${q}". Try another word.`}</Text> : null}
        {found.slice(p * per, (p + 1) * per).map(t => (
          <Pressable key={t.id} style={[st.row, {height: rowH, alignItems: 'center'}]} onPress={() => onOpen(t)} accessibilityLabel={t.title}>
            <View style={st.libIcon}><Icon name={t.icon as IconName} size={px(30)} /></View>
            <View style={{flex: 1}}>
              <Text style={st.rowTitle} numberOfLines={1}>{t.title}</Text>
              <Text style={st.small} numberOfLines={2}>{t.steps[0]}</Text>
            </View>
            <Icon name="forward" size={px(24)} />
          </Pressable>
        ))}
      </View>
      <View style={st.pager}>
        <IconBtn name="back" label="Previous page" disabled={p <= 0} onPress={() => setPg(p - 1)} />
        <Text style={st.pageText}>{q ? `${found.length} found  ·  ${p + 1} / ${pages}` : `${p + 1} / ${pages}`}</Text>
        <IconBtn name="forward" label="Next page" disabled={p >= pages - 1} onPress={() => setPg(p + 1)} />
      </View>
    </>
  );
}



// ---------- the grid of collections ----------
function CollectionGrid({items, onOpen, onNew}: {
  items: {id: string; name: string; count: number; covers: {cover: string | null; title: string}[]; auto: boolean; pic?: string; icon?: IconName; sub?: string}[];
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const [pg, setPg] = useState(0);
  const cols = 3, rows = 3;
  const cells = [...items.map(x => ({...x, add: false})), {id: '+', name: 'New collection', count: 0, covers: [], auto: false, add: true}];
  const per = cols * rows;
  const pages = Math.max(1, Math.ceil(cells.length / per));
  const p = Math.min(pg, pages - 1);
  const avail = H - px(64) - px(64) - TASK_H - px(30);
  const cellW = Math.floor((W - px(24) - (cols - 1) * px(14)) / cols);
  const cellH = Math.floor(avail / rows) - px(14);
  const coverH = cellH - px(70);
  const cw = Math.floor((cellW - px(16) - px(6)) / 2);
  const ch = Math.floor((coverH - px(6)) / 2);
  return (
    <>
      <View style={{flex: 1, paddingHorizontal: px(12), paddingTop: px(14)}}>
        {Array.from({length: rows}).map((_, r) => (
          <View key={r} style={{flexDirection: 'row', marginBottom: px(14)}}>
            {cells.slice(p * per + r * cols, p * per + r * cols + cols).map((c, i) => (
              <Pressable key={c.id} onPress={() => (c.add ? onNew() : onOpen(c.id))} style={[st.colTile, {width: cellW, height: cellH, marginLeft: i ? px(14) : 0}, c.add && {borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center'}]} accessibilityLabel={c.add ? 'New collection' : `Open ${c.name}`}>
                {c.add ? (
                  <>
                    <Icon name="plus" size={px(36)} />
                    <Text style={[st.small, {marginTop: px(8)}]}>New collection</Text>
                  </>
                ) : (
                  <>
                    {c.icon ? (
                      <View style={{height: coverH, borderRadius: px(10), backgroundColor: '#f2f2f2', alignItems: 'center', justifyContent: 'center'}}>
                        <Icon name={c.icon} size={px(52)} />
                      </View>
                    ) : c.pic ? (
                      <Image source={{uri: c.pic.startsWith('/') ? 'file://' + c.pic : c.pic}} style={{height: coverH, borderRadius: px(10)}} resizeMode="cover" />
                    ) : (
                      <View style={{height: coverH, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignContent: 'space-between', backgroundColor: '#f2f2f2', borderRadius: px(10), padding: c.covers.length ? 0 : px(8)}}>
                        {c.covers.length ? c.covers.map((x, k) => <Cover key={k} uri={x.cover} w={cw} h={ch} title={x.title} />) : <Text style={[st.small, {margin: px(8)}]}>Empty</Text>}
                      </View>
                    )}
                    <Text style={[st.rowTitle, {fontSize: px(18), marginTop: px(8)}]} numberOfLines={1}>{c.name}</Text>
                    <Text style={st.small} numberOfLines={1}>{c.sub || `${c.count} book${c.count === 1 ? '' : 's'}${c.auto ? '  ·  auto' : ''}`}</Text>
                  </>
                )}
              </Pressable>
            ))}
          </View>
        ))}
      </View>
      <View style={st.pager}>
        <IconBtn name="back" label="Previous page" disabled={p <= 0} onPress={() => setPg(p - 1)} />
        <Text style={st.pageText}>{`${p + 1} / ${pages}`}</Text>
        <IconBtn name="forward" label="Next page" disabled={p >= pages - 1} onPress={() => setPg(p + 1)} />
      </View>
    </>
  );
}

// ---------- data and storage ----------
function DataPage(props: {
  libs: Lib[];
  info: (l: Lib) => {books: number | null; line: string; when: string; busy: boolean};
  missing: Settings['missing'];
  setMissing: (v: Settings['missing']) => void;
  missingCount: number;
  onOpen: (l: Lib) => void;
  onRefresh: (l?: Lib) => void;
  onRemove: (l: Lib) => void;
  onAdd: () => void;
  onPicker: () => void;
  onMissing: () => void;
  onExclude: (l: Lib) => void;
  sheet: {when: number | null; onMake: () => void; onRead: () => void; onHelp: () => void; onSiteImport: () => void; onSiteExport: () => void};
  backup: {dir: string; when: number | null; onNow: () => void; onMove: () => void; onRestore: () => void};
}) {
  const {libs, info, missing, setMissing, missingCount, onOpen, onRefresh, onRemove, onAdd, onPicker, onMissing, backup, onExclude, sheet} = props;
  const [confirm, setConfirm] = useState<string | null>(null);
  const [pg, setPg] = useState(0);
  const [tab, setTab] = useState<'libs' | 'backup' | 'missing'>('libs');
  const per = 4;
  const pages = Math.max(1, Math.ceil(libs.length / per));
  const p = Math.min(pg, pages - 1);
  const where = (path: string) => (path === '/storage/emulated/0' ? 'Supernote' : path.replace('/storage/emulated/0', 'Supernote').replace(/^\/storage\/[^/]+/, 'SD card'));
  const tabs: {t: typeof tab; label: string}[] = [
    {t: 'libs', label: 'Libraries'},
    {t: 'backup', label: 'Backup and sheet'},
    {t: 'missing', label: `Missing books${missingCount ? ` (${missingCount})` : ''}`},
  ];
  return (
    <View style={[st.pad, {flex: 1}]}>
      <View style={[st.sheetTabs, {marginBottom: px(14)}]}>
        {tabs.map(x => (
          <Pressable key={x.t} onPress={() => setTab(x.t)} style={[st.sheetTab, tab === x.t && st.sheetTabOn]} accessibilityLabel={x.label}>
            <Text style={[st.sheetTabText, tab === x.t && {fontWeight: 'bold'}]} numberOfLines={1}>{x.label}</Text>
          </Pressable>
        ))}
      </View>
      {tab === 'libs' ? (
      <>
      {!hasNative() && <Text style={st.warn}>This copy of PurrinkShelf is missing its native part, so it can't read folders or open books.</Text>}
      <View style={st.dataHead}>
        <Text style={st.dataTitle}>Libraries</Text>
        <View style={{flexDirection: 'row'}}>
          {libs.length ? <IconBtn name="refresh" label="Refresh all libraries" onPress={() => onRefresh()} style={{marginRight: px(10)}} /> : null}
          <IconBtn dark name="folder-plus" label="Add a library folder" onPress={onAdd} />
        </View>
      </View>
      {libs.length === 0 ? (
        <View style={st.welcome}>
          <Text style={st.para}>Add a folder with your books (EPUB, PDF and more). PurrinkShelf finds every book inside it, including subfolders.</Text>
          <Btn dark icon="folder-plus" label="Add a folder" onPress={onAdd} />
          <Btn small icon="search" label="Or pick a book with Supernote's file picker" onPress={onPicker} style={{marginTop: px(10)}} />
        </View>
      ) : null}
      <View style={{height: Math.min(libs.length, per) * px(118)}}>
        {libs.slice(p * per, (p + 1) * per).map(l => {
          const i = info(l);
          const sure = confirm === l.path;
          return (
            <View key={l.path} style={[st.libCard, {height: px(106)}]}>
              <Pressable style={{flex: 1, flexDirection: 'row', alignItems: 'center'}} onPress={() => onOpen(l)} accessibilityLabel={`Open ${l.name}`}>
                <View style={st.libIcon}><Icon name={/^\/storage\/[^/]+$/.test(l.path) && !l.path.startsWith('/storage/emulated') ? 'database' : 'folder'} size={px(32)} /></View>
                <View style={{flex: 1}}>
                  <Text style={st.libName} numberOfLines={1}>{l.name}</Text>
                  <Text style={[st.small, {fontWeight: 'bold'}]} numberOfLines={1}>{i.line}</Text>
                  <Text style={st.small} numberOfLines={1}>{[where(l.path), l.exclude?.length ? `${l.exclude.length} left out` : '', i.busy ? 'checking now' : i.when ? `checked ${i.when}` : ''].filter(Boolean).join('  ·  ')}</Text>
                </View>
              </Pressable>
              {sure ? (
                <>
                  <Btn small dark icon="trash" label="Remove" onPress={() => { setConfirm(null); onRemove(l); }} style={{marginLeft: px(8)}} />
                  <IconBtn name="close" label="Keep it" onPress={() => setConfirm(null)} style={{marginLeft: px(8)}} />
                </>
              ) : (
                <>
                  <IconBtn name="hide" label={`Leave folders out of ${l.name}`} onPress={() => onExclude(l)} style={{marginLeft: px(8)}} />
                  <IconBtn name="refresh" label={`Refresh ${l.name}`} onPress={() => onRefresh(l)} disabled={i.busy} style={{marginLeft: px(8)}} />
                  <IconBtn name="trash" label={`Remove ${l.name}`} onPress={() => setConfirm(l.path)} style={{marginLeft: px(8)}} />
                </>
              )}
            </View>
          );
        })}
      </View>
      {pages > 1 ? <Arrows page={p} pages={pages} onPage={setPg} /> : null}

      </>
      ) : null}
      {tab === 'backup' ? (
      <>
      <View style={st.dataHead}>
        <Text style={st.dataTitle}>Backup</Text>
        <Text style={st.small}>{backup.when ? `Saved ${ago(backup.when)}` : 'Saves by itself after every change'}</Text>
      </View>
      <View style={[st.libCard, {flexDirection: 'column', alignItems: 'stretch', height: undefined}]}>
        <Text style={[st.small, {color: BLACK}]} numberOfLines={2}>
          {'Everything PurrinkShelf wrote (libraries, details, notes, covers chosen, bookmarks, settings) in one file. After reinstalling PurrinkShelf, it reads it back by itself.'}
        </Text>
        <Text style={[st.choiceTitle, {fontSize: px(17), marginTop: px(6)}]} numberOfLines={1}>{`${where(backup.dir).replace('Supernote/', '')}  ›  ${BACKUP_NAME}`}</Text>
        <View style={{flexDirection: 'row', marginTop: px(8)}}>
          <Btn small dark icon="save" label="Back up now" onPress={backup.onNow} style={{flex: 1}} />
          <Btn small icon="folder" label="Change folder" onPress={backup.onMove} style={{flex: 1, marginLeft: px(8)}} />
          <Btn small icon="restore" label="Restore" onPress={backup.onRestore} style={{flex: 1, marginLeft: px(8)}} />
        </View>
      </View>

      <View style={[st.dataHead, {marginTop: px(8)}]}>
        <Text style={st.dataTitle}>Book details sheet</Text>
        <Text style={st.small}>{sheet.when ? `Updated ${ago(sheet.when)}` : ''}</Text>
      </View>
      <View style={[st.libCard, {flexDirection: 'column', alignItems: 'stretch', height: undefined}]}>
        <Text style={[st.small, {color: BLACK}]} numberOfLines={5}>{`Fill in many books at once on a computer: open Document › PurrinkShelf › ${XLSX_NAME} in Excel or Google Sheets, then copy it back. With Supernote Cloud Auto Sync and the Partner app, there's no copying (How to use › Supernote Cloud). PurrinkShelf reads the changes by itself.`}</Text>
        <View style={{flexDirection: 'row', marginTop: px(8)}}>
          <Btn small icon="save" label="Make the sheet" onPress={sheet.onMake} style={{flex: 1}} />
          <Btn small icon="restore" label="Read changes now" onPress={sheet.onRead} style={{flex: 1, marginLeft: px(8)}} />
          <IconBtn name="help" label="How to fill in the sheet" onPress={sheet.onHelp} style={{marginLeft: px(8)}} />
        </View>
      </View>

      <View style={[st.dataHead, {marginTop: px(8)}]}>
        <Text style={st.dataTitle}>Goodreads and StoryGraph</Text>
      </View>
      <View style={[st.libCard, {flexDirection: 'column', alignItems: 'stretch', height: undefined}]}>
        <Text style={[st.small, {color: BLACK}]} numberOfLines={4}>{`Bring in your shelves, dates, ratings and reviews from their export file (copy it to the Supernote first). Books you haven't got yet go on your wishlist. Send yours back with ${SITE_EXPORT}: both sites can import it.`}</Text>
        <View style={{flexDirection: 'row', marginTop: px(8)}}>
          <Btn small icon="restore" label="Import their file" onPress={sheet.onSiteImport} style={{flex: 1}} />
          <Btn small icon="save" label="Make a file for them" onPress={sheet.onSiteExport} style={{flex: 1, marginLeft: px(8)}} />
        </View>
      </View>
      </>
      ) : null}
      {tab === 'missing' ? (
      <>
      <Text style={[st.dataTitle, {marginBottom: px(6)}]}>When a book's file disappears</Text>
      <View style={{flexDirection: 'row'}}>
        <Pressable style={[st.dChoice, {flex: 1, marginRight: px(8)}, missing === 'flag' && st.dChoiceOn]} onPress={() => setMissing('flag')} accessibilityLabel="Keep details and flag it">
          <View style={[st.dRadio, missing === 'flag' && st.dRadioOn]} />
          <View style={{flex: 1}}>
            <Text style={[st.choiceTitle, {fontSize: px(17)}]}>Keep and flag it</Text>
            <Text style={st.small} numberOfLines={2}>{'Reconnects when the file is back.'}</Text>
          </View>
        </Pressable>
        <Pressable style={[st.dChoice, {flex: 1}, missing === 'delete' && st.dChoiceOn]} onPress={() => setMissing('delete')} accessibilityLabel="Delete details right away">
          <View style={[st.dRadio, missing === 'delete' && st.dRadioOn]} />
          <View style={{flex: 1}}>
            <Text style={[st.choiceTitle, {fontSize: px(17)}]}>Delete its details</Text>
            <Text style={st.small} numberOfLines={2}>{'Never when the card is out.'}</Text>
          </View>
        </Pressable>
      </View>
      <Pressable style={[st.libCard, {height: px(58), marginBottom: 0}]} onPress={onMissing} accessibilityLabel="Missing links">
        <Icon name="unlink" size={px(28)} />
        <Text style={[st.choiceTitle, {flex: 1, marginLeft: px(12)}]}>{`See the missing links  (${missingCount})`}</Text>
        <Icon name="forward" size={px(24)} />
      </Pressable>
      <Text style={[st.small, {marginTop: px(10)}]}>{'A missing link is a book whose file was moved, renamed or deleted. Its details are kept and reconnect by themselves when the file is back.'}</Text>
      </>
      ) : null}
    </View>
  );
}

function MissingList({items, paging, onForget, onForgetAll, onOpen}: {
  items: {l: Lib; b: Book; m: Meta}[];
  paging: Settings['paging'];
  onForget: (x: {l: Lib; b: Book}) => void;
  onForgetAll: () => void;
  onOpen: (x: {l: Lib; b: Book}) => void;
}) {
  const [sure, setSure] = useState(false);
  const top = px(64) + px(120);
  return (
    <>
      <View style={[st.pad, {paddingBottom: 0}]}>
        <Text style={st.small}>{"These books' files are gone, but their details are kept. They reconnect by themselves when the file is back. Delete the ones you don't need."}</Text>
        <View style={{flexDirection: 'row', marginTop: px(10)}}>
          {items.length ? (
            sure ? (
              <>
                <Btn small dark icon="trash-all" label={`Delete all ${items.length}`} onPress={() => { setSure(false); onForgetAll(); }} style={{flex: 1}} />
                <Btn small icon="close" label="Keep them" onPress={() => setSure(false)} style={{marginLeft: px(10)}} />
              </>
            ) : (
              <Btn small icon="trash-all" label="Delete all" onPress={() => setSure(true)} />
            )
          ) : null}
        </View>
      </View>
      <Collection
        items={items.map(x => ({
          key: x.l.path + x.b.key,
          title: x.m.title || x.b.fileTitle,
          sub: [x.l.name, x.b.dir || '', `gone since ${ago(x.b.added)}`].filter(Boolean).join('  ·  '),
          cover: x.m.cover,
          pills: x.m.genres,
          onPress: () => onOpen(x),
          action: {icon: 'trash' as IconName, label: 'Delete its details', onPress: () => onForget(x)},
        }))}
        grid={false}
        top={top}
        paging={paging}
        empty="No missing links. Every book with details has its file."
      />
    </>
  );
}

// ---------- folders inside a library: make a folder one book, or combine books by hand ----------
function FolderView({books, libName, title, cover, wantCovers, avail, onOpen, onMakeSeries, onSplit, onCombine}: {
  books: Book[];
  libName: string;
  title: (b: Book) => string;
  cover: (b: Book) => string | null;
  wantCovers: (l: Book[]) => void;
  avail: number;
  onOpen: (b: Book) => void;
  onMakeSeries: (dir: string) => void;
  onSplit: (b: Book) => void;
  onCombine: (list: Book[], title: string) => void;
}) {
  const [dir, setDir] = useState('');
  const [pg, setPg] = useState(0);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [naming, setNaming] = useState(false);
  const [sure, setSure] = useState(false);
  useEffect(() => { setPg(0); setPicked([]); setPicking(false); setNaming(false); setSure(false); }, [dir]);
  const inside = (b: Book) => (dir ? b.dir === dir || b.dir.startsWith(dir + '/') : true);
  // folders right under this one (a series folder shows as its book instead)
  const subs = Array.from(new Set(books.filter(b => inside(b) && b.dir !== dir).map(b => (dir ? b.dir.slice(dir.length + 1) : b.dir).split('/')[0]))).sort((a, b) =>
    a.localeCompare(b, undefined, {numeric: true}),
  );
  const seriesHere = (d: string) => books.find(b => b.dir === d && (b.series === 'auto' || b.series === 'folder'));
  type Row = {kind: 'folder'; name: string; path: string; n: number} | {kind: 'book'; b: Book};
  const rows: Row[] = [];
  for (const n of subs) {
    const path = dir ? `${dir}/${n}` : n;
    const s = seriesHere(path);
    const within = books.filter(b => b.dir === path || b.dir.startsWith(path + '/'));
    if (s && within.length === 1) rows.push({kind: 'book', b: s});
    else if (within.length === 1) rows.push({kind: 'book', b: within[0]}); // a folder holding one book shows the book
    else rows.push({kind: 'folder', name: n, path, n: books.filter(b => b.dir === path || b.dir.startsWith(path + '/')).length});
  }
  books.filter(b => b.dir === dir && !(b.series === 'auto' || b.series === 'folder') ).forEach(b => rows.push({kind: 'book', b}));
  const rowH = px(84);
  const per = Math.max(3, Math.floor((avail - px(70) - (naming ? px(70) : 0)) / rowH));
  const pages = Math.max(1, Math.ceil(rows.length / per));
  const p = Math.min(pg, pages - 1);
  const shown = rows.slice(p * per, (p + 1) * per);
  const shownBooks = shown.filter(r => r.kind === 'book').map(r => (r as {b: Book}).b);
  wantCovers(shownBooks);
  const crumbs = [libName, ...dir.split('/').filter(Boolean)];
  const pickedBooks = books.filter(b => picked.includes(b.key));
  const startNaming = () => {
    const t = pickedBooks.map(title);
    let pre = t[0] || '';
    t.forEach(x => { while (pre && !x.toLowerCase().startsWith(pre.toLowerCase())) pre = pre.slice(0, -1); });
    pre = pre.replace(/[\s._\-–—:(]+$/, '').replace(/\s+(vol(ume)?|part|book)\.?$/i, '');
    setName(pre.length >= 3 ? pre : dir.split('/').pop() || t[0] || '');
    setNaming(true);
  };
  const ch = rowH - px(16);
  return (
    <>
      <View style={st.crumbBar}>
        <IconBtn name="up" label="Up one folder" disabled={!dir} onPress={() => setDir(dir.split('/').slice(0, -1).join('/'))} size={px(42)} />
        <Text style={[st.small, {flex: 1, marginLeft: px(10), color: BLACK}]} numberOfLines={1}>{crumbs.join('  ›  ')}</Text>
        {picking ? (
          <>
            <Btn small dark icon="layers" label={`Combine ${picked.length}`} onPress={() => picked.length > 1 && startNaming()} style={[{marginLeft: px(8)}, picked.length < 2 && st.dim]} />
            <IconBtn name="close" label="Stop selecting" onPress={() => { setPicking(false); setPicked([]); setNaming(false); }} size={px(42)} style={{marginLeft: px(8)}} />
          </>
        ) : (
          <>
            {dir && !seriesHere(dir) ? (
              sure ? (
                <>
                  <Btn small dark icon="layers" label={`All ${books.filter(inside).length} as one book`} onPress={() => { setSure(false); onMakeSeries(dir); }} style={{marginLeft: px(8)}} />
                  <IconBtn name="close" label="Cancel" onPress={() => setSure(false)} size={px(42)} style={{marginLeft: px(8)}} />
                </>
              ) : (
                <Btn small icon="layers" label="Make one book" onPress={() => setSure(true)} style={{marginLeft: px(8)}} />
              )
            ) : null}
            {!sure ? <IconBtn name="select" label="Select books to combine" onPress={() => setPicking(true)} size={px(42)} style={{marginLeft: px(8)}} /> : null}
          </>
        )}
      </View>
      {naming ? (
        <View style={st.nameBar}>
          <TextInput style={[st.input, {flex: 1, marginBottom: 0}]} value={name} onChangeText={setName} placeholder="Name of the combined book" />
          <IconBtn dark name="check" label="Combine" onPress={() => { if (name.trim()) { onCombine(pickedBooks, name.trim()); setPicking(false); setPicked([]); setNaming(false); } }} style={{marginLeft: px(8)}} />
        </View>
      ) : null}
      <View style={{flex: 1, paddingHorizontal: px(10)}}>
        {!rows.length ? <Text style={[st.para, {padding: px(10)}]}>Nothing in this folder.</Text> : null}
        {shown.map(r => {
          if (r.kind === 'folder') {
            return (
              <View key={'d' + r.path} style={[st.row, {height: rowH, alignItems: 'center'}]}>
                <Pressable style={{flex: 1, flexDirection: 'row', alignItems: 'center'}} onPress={() => setDir(r.path)} accessibilityLabel={`Open ${r.name}`}>
                  <View style={[st.libIcon, {width: Math.round((ch * 2) / 3), height: ch}]}><Icon name="folder" size={px(30)} /></View>
                  <View style={{flex: 1}}>
                    <Text style={st.rowTitle} numberOfLines={1}>{r.name}</Text>
                    <Text style={st.small}>{`${r.n} book${r.n === 1 ? '' : 's'}`}</Text>
                  </View>
                  <Icon name="forward" size={px(24)} />
                </Pressable>
              </View>
            );
          }
          const b = r.b;
          const sel = picked.includes(b.key);
          return (
            <View key={b.key} style={[st.row, {height: rowH, alignItems: 'center'}]}>
              <Pressable
                style={{flex: 1, flexDirection: 'row', alignItems: 'center'}}
                onPress={() => (picking ? setPicked(sel ? picked.filter(k => k !== b.key) : [...picked, b.key]) : onOpen(b))}
                accessibilityLabel={picking ? `Select ${title(b)}` : `Open ${title(b)}`}>
                {picking ? <View style={[st.triBox, {marginRight: px(10)}, sel && st.btnDark]}>{sel ? <Icon name="check" size={px(22)} color="#ffffff" /> : null}</View> : null}
                <Cover uri={cover(b)} w={Math.round((ch * 2) / 3)} h={ch} title={title(b)} />
                <View style={st.rowText}>
                  <Text style={st.rowTitle} numberOfLines={2}>{title(b)}</Text>
                  <Text style={st.small} numberOfLines={1}>
                    {b.vols.length > 1 ? `${b.vols.length} files as one book${b.series === 'group' ? ' (combined by you)' : b.series ? ' (one folder)' : ''}` : (b.files[0] || '').split('/').pop()}
                  </Text>
                </View>
              </Pressable>
              {!picking && b.series ? <Btn small icon="split" label="Split" onPress={() => onSplit(b)} style={{marginLeft: px(10)}} /> : null}
            </View>
          );
        })}
      </View>
      <View style={st.pager}>
        <IconBtn name="back" label="Previous page" disabled={p <= 0} onPress={() => setPg(p - 1)} />
        <Text style={st.pageText}>{picking ? `${picked.length} selected  ·  ${p + 1} / ${pages}` : `${p + 1} / ${pages}`}</Text>
        <IconBtn name="forward" label="Next page" disabled={p >= pages - 1} onPress={() => setPg(p + 1)} />
      </View>
    </>
  );
}

// ---------- rows for books remembered across libraries ----------
function SnapRow({x, cover, onPress, right, h}: {x: Snap; cover?: string | null; onPress: () => void; right?: React.ReactNode; h: number}) {
  const ch = h - px(14);
  return (
    <Pressable style={[st.row, {height: h, alignItems: 'center'}]} onPress={onPress}>
      <Cover uri={cover !== undefined ? cover : x.cover} w={Math.round((ch * 2) / 3)} h={ch} title={x.title} />
      <View style={[st.rowText, {alignSelf: 'stretch'}]}>
        <Text style={st.rowTitle} numberOfLines={2}>{x.title}</Text>
        <Text style={[st.small, {marginTop: px(3)}]} numberOfLines={1}>{[x.libName, x.folder].filter(Boolean).join('  ·  ') + (x.vol ? `  ·  Vol ${x.vol}` : '')}</Text>
        {x.genres?.length ? (
          <View style={[st.pillLine, {marginTop: px(6)}]}>{x.genres.slice(0, 3).map(g => <Pill tiny key={g} label={g} />)}</View>
        ) : null}
      </View>
      {right}
    </Pressable>
  );
}

function Chips({options, value, onChange}: {options: {id: string; label: string}[]; value: string; onChange: (id: string) => void}) {
  return (
    <View style={st.chipsRow}>
      {options.map(o => (
        <Pressable key={o.id} onPress={() => onChange(o.id)} style={[st.fchip, value === o.id && st.btnDark]}>
          <Text style={[st.fchipText, value === o.id && {color: '#ffffff'}]} numberOfLines={1}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Pager({p, pages, setP, note}: {p: number; pages: number; setP: (n: number) => void; note?: string}) {
  return (
    <View style={st.pager}>
      <IconBtn name="back" label="Previous page" disabled={p <= 0} onPress={() => setP(p - 1)} />
      <Text style={st.pageText}>{`${note ? note + '  ·  ' : ''}${p + 1} / ${pages}`}</Text>
      <IconBtn name="forward" label="Next page" disabled={p >= pages - 1} onPress={() => setP(p + 1)} />
    </View>
  );
}

/** one thing in a list or grid page */
type CItem = {
  key: string;
  title: string;
  sub?: string;
  cover?: string | null;
  pills?: string[];
  marks?: string[]; // black labels, e.g. "No summary"
  vol?: number;
  isNew?: boolean;
  onPress: () => void;
  action?: {icon: IconName; label: string; onPress: () => void; dark?: boolean};
};

/** count on the left, list/grid buttons on the right */
function Toolbar({text, grid, setGrid, extra}: {text: string; grid: boolean; setGrid: (g: boolean) => void; extra?: React.ReactNode}) {
  return (
    <View style={st.toolbar}>
      <Text style={[st.resCount, {flex: 1}]} numberOfLines={1}>{text}</Text>
      <View style={{flexDirection: 'row'}}>
        {extra}
        <ViewIcon kind="list" on={!grid} onPress={() => setGrid(false)} />
        <ViewIcon kind="grid" on={grid} onPress={() => setGrid(true)} />
      </View>
    </View>
  );
}

/**
 * A page of books as a list (rows) or a grid (4 across, 3 down, filling the space).
 * Turns pages with arrows by default, or scrolls when Settings say so.
 */
function Collection({items, grid, top, paging, empty}: {items: CItem[]; grid: boolean; top: number; paging: Settings['paging']; empty?: string}) {
  const [pg, setPg] = useState(0);
  const scroll = paging === 'scroll';
  const avail = H - top - TASK_H - (scroll ? 0 : px(64)) - px(6);
  const rowH = px(120);
  const cols = 4;
  const rowsG = 3;
  const cellW = Math.floor((W - px(28) - (cols - 1) * px(12)) / cols);
  const cellH = Math.floor(avail / rowsG);
  const coverH = Math.min(cellH - px(58) - px(16), Math.round((cellW - px(16)) * 1.5));
  const coverW = Math.round(coverH / 1.5);
  const per = grid ? cols * rowsG : Math.max(1, Math.floor(avail / rowH));
  const pages = Math.max(1, Math.ceil(items.length / per));
  const p = Math.min(pg, pages - 1);
  const shown = scroll ? items : items.slice(p * per, (p + 1) * per);
  if (!items.length) return <View style={[st.pad, {flex: 1}]}><Text style={st.para}>{empty || 'Nothing here yet.'}</Text></View>;

  const row = (x: CItem) => {
    const ch = rowH - px(14);
    return (
      <Pressable key={x.key} style={[st.row, {height: rowH, alignItems: 'center'}]} onPress={x.onPress}>
        <Cover uri={x.cover} w={Math.round((ch * 2) / 3)} h={ch} title={x.title} isNew={x.isNew} />
        <View style={[st.rowText, {alignSelf: 'stretch'}]}>
          <Text style={st.rowTitle} numberOfLines={2}>{x.title}</Text>
          {x.sub ? <Text style={[st.small, {marginTop: px(3)}]} numberOfLines={1}>{x.sub}</Text> : null}
          <View style={[st.pillLine, {marginTop: px(6)}]}>
            {(x.marks || []).map(t => <Pill tiny active key={t} label={t} />)}
            {(x.pills || []).slice(0, 3).map(t => <Pill tiny key={t} label={t} />)}
          </View>
        </View>
        {x.action ? <IconBtn name={x.action.icon} label={x.action.label} dark={x.action.dark} onPress={x.action.onPress} style={{marginLeft: px(8)}} /> : null}
      </Pressable>
    );
  };
  const cell = (x: CItem, i: number) => (
    <Pressable key={x.key} onPress={x.onPress} style={{width: cellW, height: cellH, marginLeft: i % cols ? px(12) : 0, alignItems: 'center'}}>
      <View style={[st.card, {width: cellW, alignItems: 'center'}]}>
        <Cover uri={x.cover} w={coverW} h={coverH} title={x.title} isNew={x.isNew} />
        {x.vol ? <View style={st.volBadge}><Text style={st.volBadgeText}>{`Vol ${x.vol}`}</Text></View> : null}
        {x.marks?.length ? (
          <View style={st.markBadge}>
            {x.marks.map(t => <Text key={t} style={st.volBadgeText}>{t}</Text>)}
          </View>
        ) : null}
        {x.action ? (
          <IconBtn name={x.action.icon} label={x.action.label} dark={x.action.dark} onPress={x.action.onPress} size={px(42)} style={{position: 'absolute', right: px(4), bottom: px(4)}} />
        ) : null}
      </View>
      <Text style={[st.cardTitle, {alignSelf: 'stretch'}]} numberOfLines={1}>{x.title}</Text>
      {x.sub ? <Text style={[st.cardSub, {alignSelf: 'stretch'}]} numberOfLines={1}>{x.sub}</Text> : null}
    </Pressable>
  );
  const body = grid ? (
    <View style={{flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: px(14), paddingTop: px(4)}}>{shown.map(cell)}</View>
  ) : (
    <View style={{paddingHorizontal: px(14)}}>{shown.map(row)}</View>
  );
  return scroll ? (
    <ScrollView style={{flex: 1}}>{body}</ScrollView>
  ) : (
    <>
      <View style={{flex: 1}}>{body}</View>
      <Pager p={p} pages={pages} setP={setPg} />
    </>
  );
}

function SnapList({items, libs, paging, grid, setGrid, empty, onOpen, onRemove, top = 0}: {items: Snap[]; libs: Lib[]; paging: Settings['paging']; grid: boolean; setGrid: (g: boolean) => void; empty: string; onOpen: (x: Snap) => void; onRemove?: (x: Snap) => void; top?: number}) {
  const [which, setWhich] = useState('all');
  const opts = [{id: 'all', label: 'All'}, ...libs.filter(l => items.some(x => x.lib === l.path)).map(l => ({id: l.path, label: l.name}))];
  const shown = items.filter(x => which === 'all' || x.lib === which);
  const chips = opts.length > 2;
  return (
    <>
      {chips ? <Chips options={opts} value={which} onChange={setWhich} /> : null}
      <Toolbar text={`${shown.length} saved`} grid={grid} setGrid={setGrid} />
      <Collection
        key={which + grid}
        grid={grid}
        top={px(64) + top + (chips ? px(62) : 0) + px(60)}
        paging={paging}
        empty={empty}
        items={shown.map(x => ({
          key: x.lib + x.key,
          title: x.title,
          sub: [x.folder || x.libName, x.vol ? `Vol ${x.vol}` : ''].filter(Boolean).join('  ·  '),
          cover: x.cover,
          pills: x.genres,
          onPress: () => onOpen(x),
          action: onRemove ? {icon: 'close', label: 'Remove bookmark', onPress: () => onRemove(x)} : undefined,
        }))}
      />
    </>
  );
}

// ---------- newly added ----------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateText = (ms: number) => {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};
function NewList({items, libs, ready, paging, grid, setGrid, cover, wantCovers, onEdit, onOpen, onAllSeen, waiting, onWaiting}: {
  waiting: Wish[];
  onWaiting: () => void;
  onAllSeen: () => void;
  items: Found[];
  libs: Lib[];
  ready: boolean;
  paging: Settings['paging'];
  grid: boolean;
  setGrid: (g: boolean) => void;
  cover: (f: Found) => string | null;
  wantCovers: (l: Found[]) => void;
  onEdit: (f: Found) => void;
  onOpen: (f: Found) => void;
}) {
  const [which, setWhich] = useState('all');
  const noGenre = (f: Found) => !(f.meta.genres?.length || f.meta.tags?.length);
  const noSum = (f: Found) => !f.meta.description;
  const justAdded = items.filter(f => f.isNew).length;
  const shown = items.filter(f => which === 'all' || (which === 'just' ? f.isNew : which === 'genre' ? noGenre(f) : which === 'summary' ? noSum(f) : f.lib.path === which));
  wantCovers(shown);
  const opts = [
    {id: 'all', label: `All (${items.length})`},
    ...(justAdded ? [{id: 'just', label: `Just added (${justAdded})`}] : []),
    {id: 'genre', label: 'No genre'},
    {id: 'summary', label: 'No summary'},
    ...(libs.length > 1 ? libs.map(l => ({id: l.path, label: l.name})) : []),
  ];
  // books you want but whose file isn't here yet (the wishlist): a reminder at the top
  const wait = waiting.length ? (
    <Pressable onPress={onWaiting} style={st.waitBar} accessibilityLabel={`${waiting.length} books on your wishlist are not here yet`}>
      <Icon name="wish" size={px(28)} />
      <View style={{flex: 1, marginLeft: px(10)}}>
        <Text style={[st.small, {color: BLACK, fontWeight: 'bold'}]}>{`Not here yet: ${waiting.length} book${waiting.length === 1 ? '' : 's'} from your wishlist`}</Text>
        <Text style={st.small} numberOfLines={1}>{waiting.slice(0, 4).map(w => w.title).join('  ·  ')}</Text>
      </View>
      <Icon name="forward" size={px(22)} />
    </Pressable>
  ) : null;
  if (!items.length) {
    return (
      <View style={[st.pad, {flex: 1}]}>
        {wait}
        {CAT ? <CatImg name={ready ? 'sleepy' : 'stretch'} w={px(150)} style={{alignSelf: 'center', marginVertical: px(20)}} /> : null}
        <Text style={[st.para, CAT && {textAlign: 'center'}]}>{ready ? 'All caught up. Every book has a genre and a summary.' : 'Looking through your libraries…'}</Text>
      </View>
    );
  }
  return (
    <>
      {wait}
      <Chips options={opts} value={which} onChange={setWhich} />
      <Toolbar text={`${shown.length} book${shown.length === 1 ? '' : 's'}  ·  newest first`} grid={grid} setGrid={setGrid} extra={justAdded ? <IconBtn name="check" label="Mark all as seen" onPress={onAllSeen} size={px(42)} style={{borderRadius: px(10)}} /> : null} />
      <Collection
        key={which + grid}
        grid={grid}
        top={px(64) + px(62) + px(60) + (waiting.length ? px(70) : 0)}
        paging={paging}
        items={shown.map(f => ({
          key: f.lib.path + f.book.key,
          title: shownTitle(f.book, f.meta),
          sub: [f.book.folder || f.lib.name, f.book.added ? dateText(f.book.added) : ''].filter(Boolean).join('  ·  '),
          cover: cover(f),
          isNew: f.isNew,
          marks: [noGenre(f) ? 'No genre' : '', noSum(f) ? 'No summary' : ''].filter(Boolean),
          onPress: () => onOpen(f),
          action: {icon: 'edit', label: 'Add details', dark: true, onPress: () => onEdit(f)},
        }))}
      />
    </>
  );
}

// ---------- "view all" pages ----------
type GItem = {key: string; title: string; sub: string; cover: string | null | undefined; f?: Found; onPress: () => void};
function Gallery({items, label, paging, grid, setGrid, wantCovers}: {items: GItem[]; label: string; paging: Settings['paging']; grid: boolean; setGrid: (g: boolean) => void; wantCovers: (l: Found[]) => void}) {
  wantCovers(items.map(x => x.f).filter(Boolean) as Found[]);
  return (
    <>
      <Toolbar text={label} grid={grid} setGrid={setGrid} />
      <Collection key={String(grid)} grid={grid} top={px(64) + px(60)} paging={paging} items={items.map(x => ({key: x.key, title: x.title, sub: x.sub, cover: x.cover, onPress: x.onPress}))} />
    </>
  );
}

/** a cover sitting in a soft rounded card, as on the Home page */
function Card({uri, w, title}: {uri: string | null | undefined; w: number; title: string}) {
  const inner = w - px(16);
  return (
    <View style={[st.card, {width: w, height: Math.round(inner * 1.5) + px(16)}]}>
      <Cover uri={uri} w={inner} h={Math.round(inner * 1.5)} title={title} />
    </View>
  );
}

// ---------- home ----------
function Home(props: {
  libs: Lib[];
  index: Found[];
  ready: boolean;
  recent: {x: Snap; f?: Found}[];
  genres: {name: string; count: number; f?: Found}[];
  searches: string[];
  paging: Settings['paging'];
  grid: boolean;
  setGrid: (g: boolean) => void;
  cover: (f: Found) => string | null;
  wantCovers: (l: Found[]) => void;
  onSearched: (q: string) => void;
  onForgetSearch: (q: string) => void;
  onOpen: (x: Snap) => void;
  onFound: (f: Found) => void;
  onGenre: (g: string) => void;
  onViewAll: (what: 'recent' | 'genres') => void;
  onLibrary: (l: Lib) => void;
  onAddLibrary: () => void;
}) {
  const {libs, index, ready, recent, genres, searches, paging, grid, setGrid, cover, wantCovers, onSearched, onForgetSearch, onOpen, onFound, onGenre, onViewAll, onAddLibrary} = props;
  const [q, setQ] = useState('');
  const [scopeOpen, setScopeOpen] = useState(false);
  const [scope, setScope] = useState('all');
  const [rp, setRp] = useState(0);
  const [gp, setGp] = useState(0);
  const scroll = paging === 'scroll';

  const search = (
    <>
      <View style={[st.searchRow, {flexDirection: 'row', alignItems: 'center'}]}>
        <View style={[st.searchBox, {flex: 1}]}>
          <View style={{marginRight: px(10)}}><Icon name="search" size={px(26)} /></View>
          <TextInput
            style={st.searchInput}
            value={q}
            onChangeText={setQ}
            placeholder="Search titles"
            placeholderTextColor="#777777"
            returnKeyType="search"
            onSubmitEditing={() => onSearched(q)}
          />
          {q ? (
            <IconBtn bare name="close" label="Clear search" onPress={() => setQ('')} size={px(42)} />
          ) : null}
        </View>
        <Pressable onPress={() => setScopeOpen(!scopeOpen)} style={[st.filterBtn, (scopeOpen || scope !== 'all') && st.btnDark]} accessibilityLabel="Search filters">
          <Icon name="settings" size={px(28)} color={scopeOpen || scope !== 'all' ? '#ffffff' : BLACK} />
        </Pressable>
      </View>
      {scopeOpen ? (
        <Chips options={[{id: 'all', label: 'All libraries'}, ...libs.map(l => ({id: l.path, label: l.name}))]} value={scope} onChange={setScope} />
      ) : null}
    </>
  );

  // ----- searching -----
  if (q.trim()) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const title = (f: Found) => shownTitle(f.book, f.meta);
    const found = index
      .filter(f => scope === 'all' || f.lib.path === scope)
      .filter(f => words.every(w => title(f).toLowerCase().includes(w) || f.book.fileTitle.toLowerCase().includes(w)))
      .sort((a, b) => Number(!title(a).toLowerCase().startsWith(words[0])) - Number(!title(b).toLowerCase().startsWith(words[0])) || title(a).localeCompare(title(b)));
    wantCovers(found.slice(0, 24));
    return (
      <View style={{flex: 1}}>
        {search}
        <Toolbar text={!ready && !found.length ? 'Searching your libraries…' : `${found.length} title${found.length === 1 ? '' : 's'}`} grid={grid} setGrid={setGrid} />
        {found.length ? (
          <Collection
            key={q + scope + grid}
            grid={grid}
            top={px(64) + px(78) + (scopeOpen ? px(62) : 0) + px(60)}
            paging={paging}
            items={found.map(f => ({
              key: f.lib.path + f.book.key,
              title: title(f),
              sub: f.book.folder || f.lib.name,
              cover: cover(f),
              pills: f.meta.genres,
              onPress: () => {
                onSearched(q);
                onFound(f);
              },
            }))}
          />
        ) : ready ? (
          <Text style={[st.para, st.pad]}>No titles match. Try fewer words.</Text>
        ) : null}
      </View>
    );
  }

  // ----- browsing -----
  const head = (label: string, sub: string, page: number, pages: number, setPage: (n: number) => void, what: 'recent' | 'genres') => (
    <View style={st.secHead}>
      <Text style={st.secTitle}>
        {label}
        <Text style={st.secSub}>{` ${sub}`}</Text>
      </Text>
      <View style={{flexDirection: 'row', alignItems: 'center'}}>
        {!scroll && pages > 1 ? (
          <>
            <IconBtn name="back" label="Previous" size={px(42)} disabled={page <= 0} onPress={() => setPage(page - 1)} style={{marginLeft: px(8)}} />
            <IconBtn name="forward" label="Next" size={px(42)} disabled={page >= pages - 1} onPress={() => setPage(page + 1)} style={{marginLeft: px(8)}} />
          </>
        ) : null}
        <IconBtn name="arrow-right" label="View all" size={px(42)} onPress={() => onViewAll(what)} style={{marginLeft: px(8)}} />
      </View>
    </View>
  );
  const row = (nodes: React.ReactNode[]) =>
    scroll ? (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{paddingHorizontal: px(16)}}>{nodes}</ScrollView>
    ) : (
      <View style={{flexDirection: 'row', paddingHorizontal: px(16)}}>{nodes}</View>
    );

  const rPer = 4;
  const rw = Math.floor((W - px(32) - (rPer - 1) * px(14)) / rPer);
  const rPages = Math.max(1, Math.ceil(recent.length / rPer));
  const rpg = Math.min(rp, rPages - 1);
  const rShown = scroll ? recent : recent.slice(rpg * rPer, (rpg + 1) * rPer);
  const gPer = 5;
  const gw = Math.floor((W - px(32) - px(20) - (gPer - 1) * px(10)) / gPer);
  const gPages = Math.max(1, Math.ceil(genres.length / gPer));
  const gpg = Math.min(gp, gPages - 1);
  const gShown = scroll ? genres : genres.slice(gpg * gPer, (gpg + 1) * gPer);
  wantCovers([...rShown.map(r => r.f), ...gShown.map(g => g.f)].filter(Boolean) as Found[]);

  const body = (
    <>
      {!libs.length ? (
        <View style={[st.welcome, {marginHorizontal: px(16)}]}>
          <Text style={st.h2}>Welcome to PurrinkShelf</Text>
          <Text style={[st.para, {fontSize: px(18)}]}>Pick a folder with your books (EPUB, PDF and more) and it becomes a library you can filter, search and bookmark.</Text>
          <Btn dark icon="folder-plus" label="Add your first library" onPress={onAddLibrary} />
        </View>
      ) : null}

      {searches.length ? (
        <View style={{paddingHorizontal: px(16)}}>
          <View style={st.secHead}>
            <Text style={st.secTitle}>Recent searches</Text>
            <IconBtn name="trash" label="Clear all searches" size={px(42)} onPress={() => onForgetSearch('')} />
          </View>
          <View style={[st.pillWrap, {maxHeight: px(84), overflow: 'hidden'}]}>
            {searches.map(t => (
              <View key={t} style={st.chip}>
                <Pressable onPress={() => setQ(t)} hitSlop={px(4)}>
                  <Text style={st.chipText}>{t}</Text>
                </Pressable>
                <Pressable onPress={() => onForgetSearch(t)} hitSlop={px(8)} accessibilityLabel={`Forget ${t}`} style={{marginLeft: px(8)}}>
                  <Icon name="close" size={px(16)} color="#555555" />
                </Pressable>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {libs.length ? (
        <>
          <SwipeArea>
          <View style={{paddingHorizontal: px(16), marginTop: px(2)}}>{head('Recently', 'read', rpg, rPages, setRp, 'recent')}</View>
          {recent.length ? (
            row(
              rShown.map((r, i) => (
                <Pressable key={r.x.lib + r.x.key} onPress={() => onOpen(r.x)} style={{width: rw, marginLeft: i ? px(14) : 0}}>
                  <View>
                    <Card uri={(r.f && cover(r.f)) || r.x.cover} w={rw} title={r.x.title} />
                    {r.x.vol ? <View style={st.volBadge}><Text style={st.volBadgeText}>{`Vol ${r.x.vol}`}</Text></View> : null}
                  </View>
                  <Text style={st.cardTitle} numberOfLines={1}>{r.x.title}</Text>
                  <Text style={st.cardSub} numberOfLines={1}>{r.x.folder || r.x.libName}</Text>
                </Pressable>
              )),
            )
          ) : (
            <Text style={[st.small, {paddingHorizontal: px(16)}]}>Books you open will show up here.</Text>
          )}
          </SwipeArea>

          <SwipeArea>
          <View style={{paddingHorizontal: px(16), marginTop: px(6)}}>{head('Explore', 'by genre', gpg, gPages, setGp, 'genres')}</View>
          {genres.length ? (
            <View style={[st.genrePanel, {marginHorizontal: px(16)}]}>
              {(scroll ? [<ScrollView key="s" horizontal showsHorizontalScrollIndicator={false}><View style={{flexDirection: 'row'}}>{gTiles()}</View></ScrollView>] : [<View key="r" style={{flexDirection: 'row'}}>{gTiles()}</View>])}
            </View>
          ) : (
            <Text style={[st.small, {paddingHorizontal: px(16)}]}>{ready ? 'Add genres to your books and they will show up here.' : 'Looking through your libraries…'}</Text>
          )}
          </SwipeArea>
        </>
      ) : null}
    </>
  );
  function gTiles() {
    return gShown.map((g, i) => (
      <Pressable key={g.name} onPress={() => onGenre(g.name)} style={{width: gw, marginLeft: i ? px(10) : 0, alignItems: 'center'}}>
        <Cover uri={g.f ? cover(g.f) : null} w={gw} h={Math.round(gw * 1.4)} title={g.name} />
        <Text style={[st.cardTitle, {textAlign: 'center'}]} numberOfLines={1}>{g.name}</Text>
        <Text style={[st.cardSub, {textAlign: 'center'}]}>{`${g.count} book${g.count === 1 ? '' : 's'}`}</Text>
      </Pressable>
    ));
  }
  return (
    <View style={{flex: 1}}>
      {search}
      {scroll ? <ScrollView style={{flex: 1}}>{body}</ScrollView> : <View style={{flex: 1, overflow: 'hidden'}}>{body}</View>}
    </View>
  );
}

// ---------- folder browser ----------
/** The card a path lives on (its volume ID), so one card is never listed twice. */
export function cardId(p: string): string | null {
  const m = p.match(/^\/(?:storage|mnt\/media_rw)\/(?!emulated|self)([^/]+)/);
  return m ? m[1].toUpperCase() : null;
}

function FolderBrowser({path, onGo, onPick, onCancel, onBookPicker, knownRoots, title}: {path: string | null; onGo: (p: string | null) => void; onPick: (p: string) => void; onCancel: () => void; onBookPicker?: () => void; knownRoots: string[]; title?: string}) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [searched, setSearched] = useState(false);
  const [roots, setRoots] = useState<{label: string; path: string}[]>([]);
  const [pg, setPg] = useState(1);
  useEffect(() => {
    setPg(1);
    (async () => {
      if (path) {
        log('list folder', path);
        setEntries((await listDir(path)).filter(e => e.isDir || /\.(epub|pdf|cbz|fb2|xps|mobi|txt)$/i.test(e.name)));
      } else {
        const r = [{label: 'Supernote (internal storage)', path: '/storage/emulated/0'}];
        // SD cards: Android's storage APIs, plus places PurrinkShelf already knows (libraries, picked books)
        const found = await storageRoots();
        log('storage roots', found.how, found.roots);
        // one row per card: the same card can be reported under several paths
        const byId = new Map<string, string>();
        for (const p of [...found.roots.filter(x => x.readable !== false).map(x => x.path), ...found.roots.map(x => x.path), ...knownRoots]) {
          const id = cardId(p);
          if (id && !byId.has(id)) byId.set(id, p);
        }
        const paths = Array.from(byId.values());
        paths.forEach((p, i) => r.push({label: `SD card${paths.length > 1 ? ' ' + (i + 1) : ''}`, path: p}));
        setRoots(r);
        setSearched(true);
      }
    })();
  }, [path]);
  const parent = path && path.split('/').length > 3 ? path.substring(0, path.lastIndexOf('/')) : null;
  const isRoot = path && roots.length && roots.some(r => r.path === path);
  const rowsPer = Math.floor((H - px(64) - px(170) - px(64)) / px(56));
  const list = entries || [];
  const pages = Math.max(1, Math.ceil(list.length / rowsPer));
  const shown = list.slice((pg - 1) * rowsPer, pg * rowsPer);
  return (
    <>
      <Header title={title || 'Add a library folder'} left="Cancel" onLeft={onCancel} />
      <View style={[st.pad, {flex: 1}]}>
        {!path ? (
          <>
            <Text style={st.para}>Where are your books?</Text>
            <Text style={st.small}>{'Tap ✓ to use a whole place as one library, or open it to choose a folder inside.'}</Text>
            {roots.map(r => (
              <View key={r.path} style={[st.folderRow, {flexDirection: 'row', alignItems: 'center'}]}>
                <Pressable style={{flex: 1, flexDirection: 'row', alignItems: 'center'}} onPress={() => onGo(r.path)} accessibilityLabel={`Open ${r.label}`}>
                  <Icon name="folder" size={px(28)} />
                  <Text style={[st.folderName, {flex: 1, marginLeft: px(12)}]}>{r.label}</Text>
                  <Icon name="forward" size={px(24)} />
                </Pressable>
                <IconBtn name="check" label={`Use all of ${r.label}`} dark onPress={() => onPick(r.path)} style={{marginLeft: px(14)}} />
              </View>
            ))}
            {searched && roots.length < 2 ? (
              <View style={[st.welcome, {marginTop: px(16)}]}>
                <Text style={[st.para, {fontSize: px(18), marginBottom: px(6)}]}>{"Can't see your SD card?"}</Text>
                <Text style={[st.small, {marginBottom: px(12)}]}>{'Pick any one book on the card with Supernote\'s file picker. PurrinkShelf then remembers where the card is, and it shows up here with a ✓ from then on.'}</Text>
                {onBookPicker ? <Btn small dark icon="search" label="Find my SD card" onPress={onBookPicker} /> : null}
              </View>
            ) : onBookPicker ? (
              <Btn small icon="search" label="Or pick a book with Supernote's file picker" onPress={onBookPicker} style={{marginTop: px(20)}} />
            ) : null}
          </>
        ) : (
          <>
            <Text style={st.small} numberOfLines={2}>{path.replace('/storage/emulated/0', 'Supernote').replace(/^\/storage\/[^/]+/, 'SD card')}</Text>
            {entries ? <Text style={[st.small, {fontWeight: 'bold'}]}>{`${entries.filter(e => e.isDir).length} folders  ·  ${entries.filter(e => !e.isDir).length} books right here (subfolders are included too)`}</Text> : null}
            <View style={{flexDirection: 'row', marginVertical: px(10)}}>
              <Btn small icon="up" a11y="Up one folder" onPress={() => onGo(isRoot ? null : parent)} />
              <Btn small dark icon="check" label="Use this folder" onPress={() => onPick(path)} style={{marginLeft: px(10), flex: 1}} />
            </View>
            {entries === null ? <Text style={st.para}>Loading…</Text> : null}
            {entries && !entries.length ? <Text style={st.para}>This folder is empty.</Text> : null}
            {shown.map(e =>
              e.isDir ? (
                <View key={e.path} style={[st.folderRow, {flexDirection: 'row', alignItems: 'center'}]}>
                  <Pressable style={{flex: 1, flexDirection: 'row', alignItems: 'center'}} onPress={() => onGo(e.path)} accessibilityLabel={`Open ${e.name}`}>
                    <Icon name="folder" size={px(26)} />
                    <Text style={[st.folderName, {flex: 1, marginLeft: px(12)}]} numberOfLines={1}>{e.name}</Text>
                    <Icon name="forward" size={px(22)} />
                  </Pressable>
                  <IconBtn name="check" label={`Use ${e.name}`} onPress={() => onPick(e.path)} size={px(42)} style={{marginLeft: px(14)}} />
                </View>
              ) : (
                <View key={e.path} style={st.folderRow}>
                  <Text style={[st.small, {fontSize: px(17)}]} numberOfLines={1}>{e.name}</Text>
                </View>
              ),
            )}
          </>
        )}
      </View>
      {path && pages > 1 ? (
        <View style={st.pager}>
          <IconBtn name="back" label="Previous page" disabled={pg <= 1} onPress={() => setPg(pg - 1)} />
          <Text style={st.pageText}>{`${pg} / ${pages}`}</Text>
          <IconBtn name="forward" label="Next page" disabled={pg >= pages} onPress={() => setPg(pg + 1)} />
        </View>
      ) : null}
    </>
  );
}

// ---------- edit page ----------
function PillEditor({label, values, setValues, used, placeholder}: {label: string; values: string[]; setValues: (v: string[]) => void; used: string[]; placeholder: string}) {
  const [text, setText] = useState('');
  const add = () => {
    const parts = text.split(',').map(x => x.trim()).filter(x => x && !values.includes(x));
    if (parts.length) setValues([...values, ...parts]);
    setText('');
  };
  const suggestions = used.filter(t => !values.includes(t));
  return (
    <>
      <Text style={st.label}>{label}</Text>
      <View style={st.pillWrap}>
        {values.map(t => <Pill key={t} label={`${t}  ✕`} active onPress={() => setValues(values.filter(x => x !== t))} />)}
        {!values.length && <Text style={st.small}>None yet.</Text>}
      </View>
      <View style={{flexDirection: 'row', alignItems: 'center'}}>
        <TextInput style={[st.input, {flex: 1}]} value={text} onChangeText={setText} placeholder={placeholder} onSubmitEditing={add} />
        <IconBtn name="plus" label="Add" onPress={add} style={{marginLeft: px(8)}} />
      </View>
      {suggestions.length > 0 && (
        <>
          <Text style={st.small}>Tap to add one you've used before:</Text>
          <View style={st.pillWrap}>{suggestions.map(t => <Pill key={t} label={`+ ${t}`} onPress={() => setValues([...values, t])} />)}</View>
        </>
      )}
    </>
  );
}

function EditPage({book, meta, allGenres, allTags, allCats, cover, onSave, onCancel, onPickCover, onSplit, onRelink, allWarnings, showWarnings, onRemovePaper}: {
  onRelink: () => void;
  allWarnings: string[];
  showWarnings: boolean;
  onRemovePaper?: () => void;
  book: Book;
  meta: Meta;
  allGenres: string[];
  allTags: string[];
  allCats: string[];
  cover: string | null;
  onSave: (m: Meta) => void;
  onCancel: () => void;
  onPickCover: () => Promise<string | null>;
  onSplit?: () => void;
}) {
  const [title, setTitle] = useState(shownTitle(book, meta));
  const autoTitle = shownTitle(book, {});
  const autoAuthor = authorOf(book, {}) || '';
  const [author, setAuthor] = useState(authorOf(book, meta) || '');
  const fromFolders = folderCats(book);
  const [cats, setCats] = useState<string[]>(catsOf(book, meta));
  const [genres, setGenres] = useState<string[]>(meta.genres || []);
  const [tags, setTags] = useState<string[]>(meta.tags || []);
  const [desc, setDesc] = useState(meta.description || '');
  const [img, setImg] = useState<string | undefined>(meta.cover);
  const [language, setLanguage] = useState(meta.language || '');
  const [status, setStatus] = useState(meta.status || '');
  const [translated, setTranslated] = useState<Meta['translated']>(meta.translated);
  const [seriesName, setSeriesName] = useState(meta.seriesName || '');
  const [seriesNo, setSeriesNo] = useState(meta.seriesNo ? String(meta.seriesNo) : '');
  const [warnings, setWarnings] = useState<string[]>(meta.warnings || []);
  const [source, setSource] = useState(meta.source || '');
  const [loanDir, setLoanDir] = useState<'lent' | 'borrowed' | null>(meta.loan?.dir || null);
  const [loanWho, setLoanWho] = useState(meta.loan?.who || '');
  const guess = (book.folder.match(/^(\w+)\s+novels?$/i) || [])[1];
  const langs = Array.from(new Set([guess, 'Chinese', 'Korean', 'Japanese', 'English'].filter(Boolean) as string[])).filter(l => l !== language);
  const result = (): Meta => ({
    title: title.trim() && title.trim() !== autoTitle ? title.trim() : undefined,
    author: author.trim() && author.trim() !== autoAuthor ? author.trim() : undefined,
    genres,
    tags,
    description: desc.trim() || undefined,
    cover: img,
    language: language.trim() || undefined,
    status: status.trim() || undefined,
    translated,
    categories: JSON.stringify(cats) === JSON.stringify(fromFolders) ? undefined : cats,
    seriesName: seriesName.trim() || undefined,
    seriesNo: seriesName.trim() && Number(seriesNo) > 0 ? Number(seriesNo) : undefined,
    warnings: warnings.length ? warnings : undefined,
    source: source.trim() || undefined,
    loan: loanDir && loanWho.trim() ? {dir: loanDir, who: loanWho.trim(), at: meta.loan?.dir === loanDir && meta.loan?.who === loanWho.trim() ? meta.loan.at : Date.now()} : undefined,
  });
  const start = useRef(JSON.stringify(result()));
  const dirty = JSON.stringify(result()) !== start.current;
  const [ask, setAsk] = useState(false);
  // leaving with changes: ask whether to keep them
  const leave = () => (dirty ? setAsk(true) : onCancel());
  return (
    <ModalCard onOutside={leave}>
      <CardHeader title="Edit details" onBack={leave} onClose={leave} />
      <ScrollView contentContainerStyle={st.pad} keyboardShouldPersistTaps="handled">
        <Text style={st.label}>Title</Text>
        <TextInput style={st.input} value={title} onChangeText={setTitle} />
        <Text style={st.small}>{`File name: ${book.fileTitle}`}</Text>
        <Text style={st.label}>Author</Text>
        <TextInput style={st.input} value={author} onChangeText={setAuthor} placeholder="Who wrote it" />
        {autoAuthor && !meta.author ? <Text style={st.small}>{'Taken from the file name (after the dash). Change it here if it is wrong.'}</Text> : null}

        <PillEditor label="Category" values={cats} setValues={setCats} used={allCats} placeholder="Type a new category, then +" />
        {fromFolders.length ? <Text style={st.small}>{`From its folders: ${fromFolders.join(' › ')}`}</Text> : null}
        <PillEditor label="Genre" values={genres} setValues={setGenres} used={allGenres} placeholder="e.g. Romance, Drama" />
        <PillEditor label="Tags" values={tags} setValues={setTags} used={allTags} placeholder="e.g. Slow Romance, First Love" />
        {showWarnings ? <PillEditor label="Content warnings" values={warnings} setValues={setWarnings} used={allWarnings} placeholder="e.g. Major character death" /> : null}

        <Text style={st.label}>Series</Text>
        <View style={{flexDirection: 'row'}}>
          <TextInput style={[st.input, {flex: 1}]} value={seriesName} onChangeText={setSeriesName} placeholder="Series name (optional)" placeholderTextColor="#888888" />
          <TextInput style={[st.input, {width: px(90), marginLeft: px(8)}]} value={seriesNo} onChangeText={t => setSeriesNo(t.replace(/[^0-9.]/g, ''))} placeholder="No." placeholderTextColor="#888888" keyboardType="numeric" />
        </View>

        <Text style={st.label}>Description</Text>
        <TextInput style={[st.input, {minHeight: px(180), textAlignVertical: 'top'}]} value={desc} onChangeText={setDesc} multiline placeholder="What's this book about?" />

        <Text style={st.label}>Language</Text>
        <TextInput style={st.input} value={language} onChangeText={setLanguage} placeholder="The language it was first written in" />
        <View style={st.pillWrap}>{langs.map(l => <Pill key={l} label={l} onPress={() => setLanguage(l)} />)}</View>

        <Text style={st.label}>Status</Text>
        <TextInput style={st.input} value={status} onChangeText={setStatus} placeholder="e.g. 94 Chapters + 6 Extras (Completed)" />

        <Text style={st.label}>Completely translated</Text>
        <View style={st.pillWrap}>
          {(['Yes', 'No'] as const).map(v => <Pill toggle key={v} label={v} active={translated === v} onPress={() => setTranslated(translated === v ? undefined : v)} />)}
        </View>

        <Text style={st.label}>Got it from</Text>
        <TextInput style={st.input} value={source} onChangeText={setSource} placeholder="A shop, a site, a friend… (optional)" placeholderTextColor="#888888" />

        <Text style={st.label}>Lent or borrowed</Text>
        <View style={st.pillWrap}>
          {(['lent', 'borrowed'] as const).map(d => <Pill toggle key={d} label={d === 'lent' ? 'Lent to someone' : 'Borrowed from someone'} active={loanDir === d} onPress={() => setLoanDir(loanDir === d ? null : d)} />)}
        </View>
        {loanDir ? <TextInput style={st.input} value={loanWho} onChangeText={setLoanWho} placeholder={loanDir === 'lent' ? 'Who has it?' : 'Whose is it?'} placeholderTextColor="#888888" /> : null}
        {loanDir ? <Text style={st.small}>{'Tap the chosen one again when it comes back.'}</Text> : null}

        <Text style={st.label}>Cover</Text>
        <View style={{flexDirection: 'row', alignItems: 'center'}}>
          <Cover uri={img || cover} w={px(100)} h={px(150)} title={title} />
          <View style={{flex: 1, marginLeft: px(14)}}>
            <Btn small icon="image" label="Choose an image" onPress={async () => {
              const p = await onPickCover();
              if (p) setImg(p);
            }} />
            <Text style={[st.small, {marginTop: px(6)}]}>{'Opens your screenshots. Take a screenshot of any cover, then pick it here.'}</Text>
            <Text style={[st.small, {marginTop: px(4), color: BLACK}]}>{`Best: ${SIZE_COVER}. Other sizes are cropped to fit.`}</Text>
            {img ? <Btn small label="Use the book's own cover" onPress={() => setImg(undefined)} style={{marginTop: px(8)}} /> : null}
          </View>
        </View>

        <Btn
          dark
          icon="check"
          a11y="Save"
          onPress={() => onSave(result())}
          style={{marginTop: px(24)}}
        />
        {onRemovePaper ? (
          <View style={[st.missingNote, {marginTop: px(24)}]}>
            <Text style={[st.small, {color: BLACK, fontWeight: 'bold'}]}>Paper book</Text>
            <Text style={st.small}>{'Listed by hand. Removing it takes it off PurrinkShelf, with its notes.'}</Text>
            <Btn small icon="trash" label="Remove this paper book" onPress={onRemovePaper} style={{marginTop: px(8)}} />
          </View>
        ) : null}
        {book.ext === 'paper' ? null : <>
        <Text style={st.label}>{book.missing ? 'File (missing)' : book.files.length > 1 ? 'Files' : 'File'}</Text>
        <View style={[st.libCard, {flexDirection: 'column', alignItems: 'stretch', height: undefined}]}>
          <Text style={[st.small, {color: BLACK}]} numberOfLines={2}>{book.missing ? `Was: ${book.key.replace(/#(vols|series)$/, '').replace(/^\//, '')}` : `${book.dir ? book.dir + ' › ' : ''}${(book.files[0] || '').split('/').pop()}${book.files.length > 1 ? `  (+${book.files.length - 1} more)` : ''}`}</Text>
          <Btn small icon="unlink" label={book.missing ? 'Find its file' : 'Link these details to a different file'} onPress={onRelink} style={{marginTop: px(8)}} />
          <Text style={[st.small, {marginTop: px(4)}]}>{"If PurrinkShelf joined the details to the wrong file, pick the right one. The tags, notes and status move with them."}</Text>
        </View>
        </>}
        {onSplit ? (
          <View style={[st.missingNote, {marginTop: px(24)}]}>
            <Text style={[st.small, {color: BLACK, fontWeight: 'bold'}]}>{`One book made of ${book.files.length} files`}</Text>
            <Text style={st.small}>{book.series === 'group' ? 'You combined these files.' : 'PurrinkShelf combined these because they share a folder named after them.'}</Text>
            <Btn small icon="split" label="Split into separate books" onPress={onSplit} style={{marginTop: px(8)}} />
          </View>
        ) : null}
        <View style={{height: px(200)}} />
      </ScrollView>
      {ask ? (
        <View style={st.overlay}>
          <View style={st.dialog}>
            <Text style={[st.h2, {marginBottom: px(6)}]}>Save your changes?</Text>
            <Text style={[st.para, {fontSize: px(18)}]}>{`You changed the details of "${title || book.fileTitle}".`}</Text>
            <Btn dark icon="check" label="Save" onPress={() => onSave(result())} />
            <Btn icon="trash" label="Discard changes" onPress={onCancel} style={{marginTop: px(10)}} />
            <Btn small label="Keep editing" onPress={() => setAsk(false)} style={{marginTop: px(10)}} />
          </View>
        </View>
      ) : null}
    </ModalCard>
  );
}

// ---------- a page that opens over the one behind it (tap outside to close) ----------
const CARD_X = px(26);
const CARD_Y = px(30);
const CARD_W = W - CARD_X * 2;
const CARD_H = H - CARD_Y * 2;
// ---------- paper books: listed by hand, kept in their own folder ----------
function PaperCard({libs, lib, onClose, onAdd, onWish}: {libs: Lib[]; lib: Lib | null; onClose: () => void; onAdd: (l: Lib, title: string, author: string) => void; onWish: (w: Wish) => void}) {
  const [kind, setKind] = useState<'ebook' | 'paper'>('ebook');
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [where, setWhere] = useState('');
  const [into, setInto] = useState<Lib | null>(lib || libs[0] || null);
  const ok = !!title.trim() && (kind === 'ebook' || !!into);
  const add = () => {
    if (!ok) return;
    if (kind === 'paper') return into && onAdd(into, title.trim(), author.trim());
    onWish({id: Date.now().toString(36), title: title.trim(), author: author.trim() || undefined, where: where.trim() || undefined, added: Date.now(), kind: 'ebook'});
  };
  return (
    <View style={[st.modalWrap, {justifyContent: 'flex-start', paddingTop: px(80)}]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Cancel" />
      <View style={[st.profCard, {width: W - px(80), backgroundColor: '#ffffff', padding: px(20)}]}>
        <Text style={[st.rowTitle, {fontSize: px(21), marginBottom: px(10)}]}>Add a book</Text>
        <View style={[st.sheetTabs, {marginBottom: px(12)}]}>
          {([['ebook', 'E-book'], ['paper', 'Paper book']] as const).map(([k, label]) => (
            <Pressable key={k} onPress={() => setKind(k)} style={[st.sheetTab, kind === k && st.sheetTabOn]} accessibilityLabel={label}>
              <Text style={[st.sheetTabText, kind === k && {fontWeight: 'bold'}]}>{label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={[st.small, {marginBottom: px(3)}]}>Title</Text>
        <TextInput style={st.input} value={title} onChangeText={setTitle} placeholder={kind === 'ebook' ? 'The book you want to add' : 'The book on your shelf'} placeholderTextColor="#888888" maxLength={120} />
        <Text style={[st.small, {marginBottom: px(3), marginTop: px(6)}]}>Author</Text>
        <TextInput style={st.input} value={author} onChangeText={setAuthor} placeholder="Optional" placeholderTextColor="#888888" maxLength={80} />
        {kind === 'ebook' ? (
          <>
            <Text style={[st.small, {marginBottom: px(3), marginTop: px(6)}]}>Where to get it</Text>
            <TextInput style={st.input} value={where} onChangeText={setWhere} placeholder="A shop, a site… (optional)" placeholderTextColor="#888888" maxLength={120} />
            <Text style={[st.small, {marginTop: px(8)}]}>{'The file isn\'t on your Supernote yet, so it goes on your wishlist and waits in the New tab. Copy the EPUB into a library folder (by USB, Supernote Cloud or Browse & Access) and PurrinkShelf finds it, then takes it off the list by itself.'}</Text>
          </>
        ) : (
          <>
            {libs.length > 1 ? (
              <>
                <Text style={[st.small, {marginBottom: px(3), marginTop: px(6)}]}>List it in</Text>
                <View style={st.pillWrap}>{libs.map(l => <Pill toggle key={l.path} label={l.name} active={into?.path === l.path} onPress={() => setInto(l)} />)}</View>
              </>
            ) : null}
            <Text style={[st.small, {marginTop: px(8)}]}>{`It goes in its own "${PAPER_DIR}" folder, apart from your e-books, and works like any book: genres, tags, notes, reading status, collections. Next you can add its cover and details.`}</Text>
          </>
        )}
        <View style={{flexDirection: 'row', justifyContent: 'flex-end', marginTop: px(12)}}>
          <IconBtn name="close" label="Cancel" onPress={onClose} style={{marginRight: px(10)}} />
          <IconBtn dark name="check" label="Add it" disabled={!ok} onPress={add} />
        </View>
      </View>
    </View>
  );
}

// ---------- activity: every message PurrinkShelf showed (new books, filled details, arrivals…) ----------
function ActivityCard({items, onClose, onClear}: {items: {t: string; at: number}[]; onClose: () => void; onClear: () => void}) {
  const [pg, setPg] = useState(0);
  const per = 11;
  const pages = Math.max(1, Math.ceil(items.length / per));
  const p = Math.min(pg, pages - 1);
  const day = (ms: number) => new Date(ms).toDateString();
  const time = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const chunk = items.slice(p * per, p * per + per);
  return (
    <ModalCard onOutside={onClose}>
      <CardHeader title="Activity" onBack={onClose} onClose={onClose} right={items.length ? <IconBtn name="trash" label="Clear activity" onPress={onClear} style={{marginRight: px(8)}} /> : null} />
      <View style={[st.pad, {flex: 1}]}>
        {!items.length ? (
          <Text style={[st.para, {textAlign: 'center', marginTop: px(40)}]}>Nothing yet. New and removed books, details filled in, books from your wishlist and other changes are listed here.</Text>
        ) : (
          chunk.map((x, i) => (
            <View key={x.at + x.t}>
              {i === 0 || day(chunk[i - 1].at) !== day(x.at) ? <Text style={[st.section, {marginTop: i ? px(12) : 0}]}>{dateText(x.at)}</Text> : null}
              <View style={st.histRow}>
                <Text style={[st.small, {width: px(56)}]}>{time(x.at)}</Text>
                <Text style={[st.small, {flex: 1, color: BLACK, fontSize: px(16)}]} numberOfLines={2}>{x.t}</Text>
              </View>
            </View>
          ))
        )}
      </View>
      <View style={st.pager}>
        <IconBtn name="back" label="Newer" disabled={p <= 0} onPress={() => setPg(p - 1)} />
        <Text style={st.pageText}>{`${p + 1} / ${pages}`}</Text>
        <IconBtn name="forward" label="Older" disabled={p >= pages - 1} onPress={() => setPg(p + 1)} />
      </View>
    </ModalCard>
  );
}
const CALIBRE_EXT = /\.(epub|pdf|mobi|azw3?|txt|docx|cbz|cbr|fb2|rtf|djvu)$/i;
// ---------- Calibre: books changed in both places, and your choices (which can be changed until the next sync) ----------
const CAL_WORD: {[f in CalField]: string} = {title: 'title', author: 'author', description: 'description', genres: 'genres', tags: 'tags', series: 'series', language: 'language'};
function CalibreCard({items, at, view, setView, onDecide, onAll, preview, onClose}: {
  items: Found[]; at?: number; view: {kind: 'list'} | {kind: 'book'; lib: string; key: string; f?: CalField};
  setView: (v: {kind: 'list'} | {kind: 'book'; lib: string; key: string; f?: CalField}) => void;
  onDecide: (f: Found, field: CalField, use: 'sn' | 'cal') => void; onAll: (use: 'sn' | 'cal') => void;
  preview: (f: Found, m: Meta, diff: CalField) => React.ReactNode; onClose: () => void;
}) {
  const [pg, setPg] = useState(0);
  const [tab, setTab] = useState<'sn' | 'cal'>('sn');
  const waiting = items.filter(f => Object.keys(f.meta.calibre?.pending || {}).length);
  const decided = items.filter(f => !Object.keys(f.meta.calibre?.pending || {}).length && Object.keys(f.meta.calibre?.decided || {}).length);
  if (view.kind === 'book') {
    const f = items.find(x => x.lib.path === view.lib && x.book.key === view.key);
    if (!f) return null;
    const c = f.meta.calibre || {};
    const fields = CAL_FIELDS.map(x => x.id).filter(x => c.pending?.[x] !== undefined || c.decided?.[x]);
    const field = view.f && fields.includes(view.f) ? view.f : fields[0];
    const pend = c.pending?.[field];
    const dec = c.decided?.[field];
    const inUse: 'sn' | 'cal' | null = pend !== undefined ? null : dec?.use || null;
    const sn = pend !== undefined ? calValue(f.book, f.meta, field) : dec?.sn ?? '';
    const cal = pend !== undefined ? pend : dec?.cal ?? '';
    const shown: Meta = {...f.meta, ...calPatch(field, tab === 'cal' ? cal : sn)};
    const sc = Math.min((CARD_W - px(40)) / CARD_W, (CARD_H - px(64) - px(36) - (fields.length > 1 ? px(48) : 0) - px(60) - px(44) - px(130)) / CARD_H);
    const title = shownTitle(f.book, f.meta);
    return (
      <ModalCard onOutside={() => setView({kind: 'list'})}>
        <CardHeader title={title} onBack={() => setView({kind: 'list'})} onClose={onClose} />
        <View style={[st.pad, {flex: 1, paddingTop: px(8)}]}>
          <Text style={st.small}>{pend !== undefined ? 'Changed in both places since the last sync. Tap a tab to compare.' : 'You chose this one. Tap the other tab to look at it, and switch if you like.'}</Text>
          {fields.length > 1 ? (
            <View style={[st.pillWrap, {marginTop: px(8), height: px(40)}]}>
              {fields.map(x => <Pill toggle small key={x} label={CAL_FIELDS.find(y => y.id === x)!.label + (c.pending?.[x] !== undefined ? ' · choose' : '')} active={x === field} onPress={() => { setTab('sn'); setView({...view, f: x}); }} />)}
            </View>
          ) : null}
          <View style={{marginTop: px(8)}}>
            <Seg options={[
              {label: `On Supernote${inUse === 'sn' ? ' · in use' : ''}`, on: tab === 'sn', onPress: () => setTab('sn')},
              {label: `From Calibre${inUse === 'cal' ? ' · in use' : ''}`, on: tab === 'cal', onPress: () => setTab('cal')},
            ]} />
          </View>
          <View style={{alignItems: 'center', marginTop: px(10)}}>
            <View style={{width: Math.round(CARD_W * sc), height: Math.round(CARD_H * sc), overflow: 'hidden', borderWidth: 2, borderColor: BLACK, borderRadius: px(14)}} pointerEvents="none">
              <View style={{width: CARD_W, height: CARD_H, backgroundColor: '#ffffff', transform: [{translateX: (-CARD_W * (1 - sc)) / 2}, {translateY: (-CARD_H * (1 - sc)) / 2}, {scale: sc}]}}>
                {preview(f, shown, field)}
              </View>
            </View>
          </View>
          <Text style={[st.small, {textAlign: 'center', marginTop: px(14)}]}>{`How the book card will look with this version. Different: ${CAL_WORD[field]} (marked).`}</Text>
          <View style={{flex: 1}} />
          <View style={{flexDirection: 'row'}}>
            <Btn label="Back" onPress={() => setView({kind: 'list'})} style={{flex: 1, marginRight: px(8)}} />
            {inUse === tab ? (
              <View style={[st.btn, {flex: 2, borderColor: '#999999'}]}><Text style={[st.btnText, {color: '#777777'}]}>In use</Text></View>
            ) : (
              <Btn dark label={`${inUse ? 'Switch to' : 'Use'} ${tab === 'sn' ? 'Supernote' : 'Calibre'} version`} onPress={() => onDecide(f, field, tab)} style={{flex: 2}} />
            )}
          </View>
        </View>
      </ModalCard>
    );
  }
  type Row = {f: Found; done: boolean};
  const rows: Row[] = [...waiting.map(f => ({f, done: false})), ...decided.map(f => ({f, done: true}))];
  const per = 7;
  const pages = Math.max(1, Math.ceil(rows.length / per));
  const p = Math.min(pg, pages - 1);
  const chunk = rows.slice(p * per, (p + 1) * per);
  const using = (f: Found) => Object.entries(f.meta.calibre?.decided || {}).map(([k, d]) => `${d!.use === 'sn' ? 'Supernote' : 'Calibre'} ${CAL_WORD[k as CalField]}`).join(', ');
  return (
    <ModalCard onOutside={onClose}>
      <CardHeader title="Changes from Calibre" onBack={onClose} onClose={onClose} />
      <View style={[st.pad, {flex: 1, paddingTop: px(8)}]}>
        <Text style={st.small}>{at ? `Synced ${new Date(at).toLocaleString(undefined, {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'})}. Changes made in only one place were taken over by themselves.` : 'Not synced yet.'}</Text>
        {!rows.length ? <Text style={[st.para, {marginTop: px(16)}]}>Nothing to choose: Calibre and PurrinkShelf agree.</Text> : null}
        {chunk.map((r, i) => {
          const first = i === 0 || chunk[i - 1].done !== r.done;
          const fields = Object.keys(r.done ? r.f.meta.calibre?.decided || {} : r.f.meta.calibre?.pending || {}) as CalField[];
          return (
            <View key={r.f.lib.path + r.f.book.key}>
              {first ? (
                <View style={{flexDirection: 'row', alignItems: 'baseline', marginTop: px(14), marginBottom: px(6)}}>
                  <Text style={[st.rowTitle, {fontSize: px(17), flex: 1}]}>{r.done ? 'Decided' : 'Needs a choice'}</Text>
                  <Text style={st.small}>{r.done ? 'tap to change your mind' : 'changed in both places'}</Text>
                </View>
              ) : null}
              <Pressable onPress={() => { setTab('sn'); setView({kind: 'book', lib: r.f.lib.path, key: r.f.book.key}); }} style={[st.calRow, r.done && st.chRowRead]} accessibilityLabel={`${r.done ? 'Change' : 'Choose'}: ${shownTitle(r.f.book, r.f.meta)}`}>
                <View style={{flex: 1}}>
                  <Text style={st.rowTitle} numberOfLines={1}>{shownTitle(r.f.book, r.f.meta)}</Text>
                  <Text style={[st.small, {color: r.done ? BLACK : '#555555'}]} numberOfLines={1}>{r.done ? `Using: ${using(r.f)}` : fields.map(x => CAL_FIELDS.find(y => y.id === x)!.label).join(', ')}</Text>
                </View>
                <Pill small label={r.done ? 'Change' : 'Choose'} />
              </Pressable>
            </View>
          );
        })}
        {rows.length ? <Text style={[st.small, {marginTop: px(12)}]}>Both versions are kept until the next sync, so you can switch back any time. Also on each book page: Details › Calibre.</Text> : null}
        <View style={{flex: 1}} />
        {pages > 1 ? <Arrows page={p} pages={pages} onPage={setPg} /> : null}
        {waiting.length ? (
          <View style={{flexDirection: 'row', marginTop: px(8)}}>
            <Btn label="Keep all Supernote" onPress={() => onAll('sn')} style={{flex: 1, marginRight: px(8)}} />
            <Btn label="Use all Calibre" onPress={() => onAll('cal')} style={{flex: 1}} />
          </View>
        ) : null}
      </View>
    </ModalCard>
  );
}

function ModalCard({onOutside, children}: {onOutside: () => void; children: React.ReactNode}) {
  return (
    <View style={st.cardWrap}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onOutside} accessibilityLabel="Outside the page" />
      <SwipeArea stop style={st.pageCard}>{children}</SwipeArea>
      {CAT ? <CatImg name="peek" w={px(78)} style={{position: 'absolute', top: Math.max(0, CARD_Y - Math.round(px(78) * CAT_RATIO.peek * 0.82)), left: CARD_X + px(150)}} /> : null}
    </View>
  );
}
function CardHeader({title, onBack, onClose, right}: {title: string; onBack: () => void; onClose: () => void; right?: React.ReactNode}) {
  return (
    <View style={st.header}>
      <IconBtn bare name="back" label="Back" onPress={onBack} iconSize={px(30)} />
      <Text style={st.headerTitle} numberOfLines={1}>{title}</Text>
      {right}
      <IconBtn bare name="close" label="Close page" onPress={onClose} iconSize={px(30)} />
    </View>
  );
}

const st = StyleSheet.create({
  diffBox: {borderWidth: 2, borderStyle: 'dashed', borderColor: BLACK, backgroundColor: '#e9e9e9', borderRadius: px(8), marginHorizontal: -px(3), paddingHorizontal: px(3)},
  diffInline: {borderWidth: 2, borderStyle: 'dashed', borderColor: BLACK, backgroundColor: '#e9e9e9', borderRadius: px(6), alignSelf: 'flex-start', paddingHorizontal: px(4)},
  dropMenu: {position: 'absolute', width: px(300), backgroundColor: '#ffffff', borderWidth: 2.5, borderColor: BLACK, borderRadius: px(14), overflow: 'hidden'},
  dropRow: {flexDirection: 'row', alignItems: 'center', minHeight: px(52), paddingHorizontal: px(14)},
  dropLine: {borderTopWidth: 1, borderColor: '#bbbbbb'},
  calRow: {flexDirection: 'row', alignItems: 'center', minHeight: px(62), borderWidth: 2, borderColor: BLACK, borderRadius: px(12), paddingHorizontal: px(12), paddingVertical: px(6), marginBottom: px(8), backgroundColor: '#ffffff'},
  aboutLink: {flexDirection: 'row', alignItems: 'center', height: px(56), borderWidth: 1.5, borderColor: BLACK, borderRadius: px(16), paddingHorizontal: px(14)},
  showRow: {flexDirection: 'row', alignItems: 'center', paddingVertical: px(10), borderBottomWidth: 1, borderColor: '#dddddd'},
  showSection: {fontSize: px(22), marginBottom: px(2), paddingBottom: px(5), borderColor: BLACK},
  showTitle: {fontSize: px(16), lineHeight: px(20), fontWeight: '600', color: BLACK},
  catEye: {width: px(7), height: px(7), borderRadius: px(4), backgroundColor: '#ffffff'},
  descFrame: {flex: 1, borderWidth: 2.5, borderColor: BLACK, borderRadius: px(22), alignItems: 'center', justifyContent: 'center'},
  byLineSmall: {fontSize: px(14), lineHeight: px(18), color: '#444444', marginTop: px(1), flexShrink: 0},
  waitBar: {flexDirection: 'row', alignItems: 'center', height: px(62), marginHorizontal: px(12), marginTop: px(8), paddingHorizontal: px(12), borderWidth: 2, borderStyle: 'dashed', borderColor: BLACK, borderRadius: px(14)},
  rowStars: {position: 'absolute', right: 0, bottom: px(2), backgroundColor: '#ffffff', paddingLeft: px(6), paddingTop: px(3), alignItems: 'flex-end'},
  dupMark: {borderWidth: 1.5, borderColor: BLACK, borderRadius: px(10), paddingHorizontal: px(6), marginLeft: px(6)},
  dupMarkText: {fontSize: px(13), fontWeight: 'bold', color: BLACK},
  byLine: {fontSize: px(15), color: '#444444', fontWeight: 'bold', marginBottom: px(1)},
  statusChip: {flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderColor: BLACK, borderRadius: px(22), height: px(44), paddingHorizontal: px(12), marginLeft: px(10)},
  statusText: {fontSize: px(17), fontWeight: 'bold', color: BLACK, flexShrink: 1},
  statusPick: {flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderColor: BLACK, borderRadius: px(24), height: px(50), paddingHorizontal: px(16), marginRight: px(10), marginBottom: px(10)},
  histRow: {flexDirection: 'row', alignItems: 'center', height: px(40), borderBottomWidth: 1, borderColor: '#dddddd'},
  colChips: {flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: px(12), paddingTop: px(10), height: px(120), overflow: 'hidden', borderBottomWidth: 1, borderColor: '#888888'},
  ruleRow: {flexDirection: 'row', alignItems: 'center', marginBottom: px(8)},
  ruleBit: {flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderColor: BLACK, borderRadius: px(10), height: px(46), paddingHorizontal: px(10), marginRight: px(6)},
  ruleText: {fontSize: px(17), fontWeight: 'bold', color: BLACK, marginRight: px(4), flexShrink: 1},
  permRow: {flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: BLACK, borderRadius: px(12), padding: px(12), marginTop: px(10)},
  permState: {borderWidth: 1.5, borderColor: BLACK, borderRadius: px(14), paddingHorizontal: px(10), paddingVertical: px(4), marginLeft: px(8)},
  helpSearch: {flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderColor: BLACK, borderRadius: px(28), height: px(56), paddingHorizontal: px(16)},
  helpInput: {flex: 1, fontSize: px(19), color: BLACK, marginLeft: px(10)},
  helpStep: {flexDirection: 'row', alignItems: 'flex-start', marginBottom: px(16)},
  helpNum: {width: px(34), height: px(34), borderRadius: px(17), backgroundColor: BLACK, alignItems: 'center', justifyContent: 'center', marginRight: px(14), marginTop: px(2)},
  helpNumText: {color: '#ffffff', fontWeight: 'bold', fontSize: px(17)},
  cardWrap: {position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.28)', paddingHorizontal: CARD_X, paddingVertical: CARD_Y},
  pageCard: {flex: 1, backgroundColor: '#ffffff', borderWidth: 2.5, borderColor: BLACK, borderRadius: px(20), overflow: 'hidden'},
  screen: {flex: 1, backgroundColor: '#ffffff'},
  pad: {padding: px(16)},
  header: {height: px(64), flexDirection: 'row', alignItems: 'center', borderBottomWidth: 2, borderColor: BLACK, paddingHorizontal: px(12)},
  headerBtn: {paddingVertical: px(8), paddingHorizontal: px(6)},
  headerBtnText: {fontSize: px(20), color: BLACK},
  headerTitle: {flex: 1, textAlign: 'center', fontSize: px(22), fontWeight: 'bold', color: BLACK},
  h1: {fontSize: px(28), fontWeight: 'bold', color: BLACK, marginBottom: px(14)},
  h2: {fontSize: px(24), fontWeight: 'bold', color: BLACK, marginTop: px(18), marginBottom: px(10)},
  para: {fontSize: px(20), lineHeight: px(30), color: BLACK, marginBottom: px(12)},
  small: {fontSize: px(15), color: '#333333'},
  warn: {fontSize: px(18), color: BLACK, borderWidth: 2, borderColor: BLACK, padding: px(12), marginBottom: px(12)},
  label: {fontSize: px(19), fontWeight: 'bold', color: BLACK, marginTop: px(18), marginBottom: px(6)},
  input: {borderWidth: 2, borderColor: BLACK, borderRadius: px(8), fontSize: px(19), color: BLACK, paddingHorizontal: px(10), paddingVertical: px(8), marginBottom: px(6)},
  btn: {borderWidth: 2, borderColor: BLACK, borderRadius: px(12), paddingVertical: px(14), paddingHorizontal: px(16), alignItems: 'center'},
  btnSmall: {paddingVertical: px(8), paddingHorizontal: px(12), borderRadius: px(10)},
  btnDark: {backgroundColor: BLACK},
  btnText: {fontSize: px(21), fontWeight: 'bold', color: BLACK},
  btnTextSmall: {fontSize: px(17)},
  libRow: {flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderColor: BLACK, borderRadius: px(10), padding: px(14), marginBottom: px(12)},
  libName: {fontSize: px(24), fontWeight: 'bold', color: BLACK},
  folderRow: {borderBottomWidth: 1, borderColor: '#888888', height: px(56), justifyContent: 'center'},
  folderName: {fontSize: px(20), color: BLACK},
  side: {borderRightWidth: 2, borderColor: BLACK},
  sideHead: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: px(4)},
  sideTitle: {fontSize: px(22), fontWeight: 'bold', color: BLACK},
  clear: {fontSize: px(17), color: BLACK, textDecorationLine: 'underline'},
  section: {fontSize: px(18), fontWeight: 'bold', color: BLACK, marginTop: px(10), marginBottom: px(4), borderBottomWidth: 1, borderColor: '#888888', paddingBottom: px(3)},
  hint: {fontSize: px(13), color: '#444444', marginBottom: px(6)},
  modeRow: {flexDirection: 'row', alignItems: 'center', marginTop: px(6), marginBottom: px(6)},
  fRow: {flexDirection: 'row', alignItems: 'center', height: px(40)},
  box: {width: px(24), height: px(24), borderWidth: 2, borderColor: BLACK, borderRadius: px(4), alignItems: 'center', justifyContent: 'center', marginRight: px(8)},
  boxMark: {fontSize: px(16), lineHeight: px(20), fontWeight: 'bold', color: BLACK},
  fLabel: {flex: 1, fontSize: px(17), color: BLACK},
  fCount: {fontSize: px(15), color: '#444444', marginLeft: px(4)},
  gPager: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: px(56), borderTopWidth: 1, borderColor: '#888888'},
  arrow: {width: px(64), height: px(44), borderWidth: 2, borderColor: BLACK, borderRadius: px(22), alignItems: 'center', justifyContent: 'center'},
  arrowText: {fontSize: px(30), lineHeight: px(34), color: BLACK, fontWeight: 'bold'},
  iconBtn: {width: px(48), height: px(42), borderWidth: 2, borderColor: BLACK, borderRadius: px(8), alignItems: 'center', justifyContent: 'center', marginLeft: px(8)},
  resBar: {height: px(58), flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: px(10), paddingTop: px(8)},
  resCount: {fontSize: px(19), fontWeight: 'bold', color: BLACK},
  pillWrap: {flexDirection: 'row', flexWrap: 'wrap', marginVertical: px(4)},
  pillLine: {flexDirection: 'row', flexWrap: 'nowrap', overflow: 'hidden', marginTop: px(2), marginBottom: px(1), height: px(31), paddingTop: px(3), alignItems: 'flex-start', paddingLeft: px(1)}, // room so the pills' top and bottom lines are never cut
  pill: {borderWidth: 2, borderColor: BLACK, borderRadius: px(30), paddingHorizontal: px(12), paddingVertical: px(4), marginRight: px(6), marginBottom: px(6), justifyContent: 'center'},
  pillSmall: {paddingHorizontal: px(10), paddingVertical: px(3), marginRight: px(6), marginBottom: px(5)},
  pillTiny: {paddingHorizontal: px(9), paddingVertical: px(2), marginRight: px(5), marginBottom: 0}, // book pages: genres and tags
  pillActive: {backgroundColor: BLACK},
  pillText: {fontSize: px(15), lineHeight: px(20), color: BLACK},
  row: {flexDirection: 'row', borderBottomWidth: 1, borderColor: '#888888', paddingVertical: px(7), overflow: 'hidden'},
  rowText: {flex: 1, marginLeft: px(12), overflow: 'hidden'},
  rowTitle: {fontSize: px(18), lineHeight: px(22), fontWeight: 'bold', color: BLACK},
  teaser: {fontSize: px(15), color: '#222222', lineHeight: px(19)},
  gridCell: {flex: 1, alignItems: 'center', paddingTop: px(6)},
  gridTitle: {fontSize: px(14), fontWeight: 'bold', color: BLACK, textAlign: 'center', marginTop: px(4), paddingHorizontal: px(4)},
  pagerClear: {paddingRight: px(124)}, // the raised Profile button sits under the right end
  pager: {height: px(64), flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 2, borderColor: BLACK, paddingHorizontal: px(12)},
  pageBtn: {borderWidth: 2, borderColor: BLACK, borderRadius: px(30), paddingHorizontal: px(20), paddingVertical: px(8)},
  pageBtnText: {fontSize: px(19), color: BLACK},
  pageText: {fontSize: px(19), color: BLACK},
  dim: {opacity: 0.3},
  noCover: {borderWidth: 1.5, borderColor: BLACK, backgroundColor: '#f2f2f2', alignItems: 'center', justifyContent: 'center', padding: px(4)},
  noCoverText: {color: BLACK, textAlign: 'center', fontWeight: 'bold'},
  bookTitle: {fontSize: px(26), lineHeight: px(34), fontWeight: 'bold', color: BLACK},
  bookLeft: {borderRightWidth: 1.5, borderColor: '#888888'},
  startBtn: {height: px(48), flexDirection: 'row', backgroundColor: BLACK, borderRadius: px(10), alignItems: 'center', justifyContent: 'center'},
  startText: {fontSize: px(18), fontWeight: 'bold', color: '#ffffff'},
  editBtn: {borderWidth: 1.5, borderColor: BLACK, borderRadius: px(20), paddingHorizontal: px(14), paddingVertical: px(5)},
  editText: {fontSize: px(17), color: BLACK},
  infoLabel: {fontSize: px(18), fontWeight: 'bold', color: BLACK, marginTop: px(4)},
  infoValue: {fontSize: px(17), lineHeight: px(24), color: BLACK},
  taskbar: {height: TASK_H - TASK_BUMP, marginTop: TASK_BUMP, flexDirection: 'row', borderTopWidth: px(2), borderColor: BLACK, backgroundColor: '#ffffff', overflow: 'visible'},
  taskbarBox: {height: TASK_H, paddingTop: 0},
  // a half circle cut down into the bar (only its lower half shows), with the button sitting in it
  dip: {position: 'absolute', top: -px(3), alignSelf: 'center', width: px(137), height: px(54)}, // tools/logo/taskbar-dip.svg
  taskCta: {position: 'absolute', top: -px(8), alignSelf: 'center', width: px(52), height: px(52), borderRadius: px(26), borderWidth: px(4), borderColor: BLACK, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center'},
  taskLabel: {position: 'absolute', bottom: px(6), fontSize: px(14), color: '#555555'},
  taskLabelOn: {fontWeight: 'bold', fontSize: px(15), color: BLACK, bottom: px(4)},
  task: {flex: 1, alignItems: 'center', justifyContent: 'flex-start'},
  taskIcon: {width: px(64), height: px(48), borderRadius: px(24), alignItems: 'center', justifyContent: 'center'},
  taskText: {fontSize: px(13), color: BLACK, marginTop: px(1)},
  dropWrap: {position: 'absolute', left: 0, right: 0, top: px(64), bottom: 0, backgroundColor: 'rgba(0,0,0,0.3)', zIndex: 20},
  drop: {backgroundColor: '#ffffff', borderBottomWidth: 2, borderColor: BLACK, borderBottomLeftRadius: px(18), borderBottomRightRadius: px(18), padding: px(12)},
  ruleOpen: {borderWidth: 3},
  ruleDrop: {backgroundColor: '#ffffff', borderWidth: 2, borderColor: BLACK, borderRadius: px(16), padding: px(6), paddingBottom: px(10)},
  collPic: {width: px(116), height: px(87), borderWidth: 2, borderStyle: 'dashed', borderColor: BLACK, borderRadius: px(12), alignItems: 'center', justifyContent: 'center', overflow: 'hidden'},
  editBar: {flexDirection: 'row', alignItems: 'center', height: px(58), paddingHorizontal: px(16), borderBottomWidth: 1, borderColor: '#888888', backgroundColor: '#f2f2f2'},
  colTile: {borderWidth: 2, borderColor: BLACK, borderRadius: px(16), padding: px(8), overflow: 'hidden'},
  toastStack: {position: 'absolute', left: px(70), right: px(70), bottom: TASK_H + px(76)},
  toast: {marginTop: px(6), flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.72)', borderWidth: 1.5, borderColor: 'rgba(0,0,0,0.55)', borderRadius: px(20), paddingVertical: px(6), paddingHorizontal: px(14)},
  toastText: {color: BLACK, fontSize: px(15), textAlign: 'center', marginLeft: px(6), flexShrink: 1},
  triRow: {flexDirection: 'row', alignItems: 'center', height: px(50), borderBottomWidth: 1, borderColor: '#dddddd'},
  triBox: {width: px(30), height: px(30), borderWidth: 2, borderColor: BLACK, borderRadius: px(7), alignItems: 'center', justifyContent: 'center', marginRight: px(14)},
  triLabel: {flex: 1, fontSize: px(19), color: BLACK},
  sheetTabs: {flexDirection: 'row', borderBottomWidth: 2, borderColor: BLACK},
  sheetTab: {flex: 1, alignItems: 'center', paddingVertical: px(10), borderBottomWidth: 4, borderColor: 'transparent', marginBottom: -2},
  sheetTabOn: {borderColor: BLACK},
  sheetTabText: {fontSize: px(18), color: BLACK},
  catRow: {flexDirection: 'row', alignItems: 'center', height: px(48), borderRadius: px(10), paddingRight: px(12), marginBottom: px(4)},
  catName: {flex: 1, fontSize: px(20), fontWeight: 'bold', color: BLACK},
  dataHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: px(10)},
  dataTitle: {fontSize: px(22), fontWeight: 'bold', color: BLACK},
  dChoice: {flexDirection: 'row', alignItems: 'flex-start', borderWidth: 1.5, borderColor: '#999999', borderRadius: px(12), padding: px(12), marginBottom: px(8)},
  dChoiceOn: {borderColor: BLACK, borderWidth: 2.5},
  choiceTitle: {fontSize: px(19), fontWeight: 'bold', color: BLACK, marginBottom: px(2)},
  dRadio: {width: px(24), height: px(24), borderRadius: px(12), borderWidth: 2, borderColor: BLACK, marginRight: px(12), marginTop: px(2)},
  dRadioOn: {borderWidth: px(8)},
  missingNote: {borderWidth: 2, borderStyle: 'dashed', borderColor: BLACK, borderRadius: px(10), padding: px(10)},
  crumbBar: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: px(10), height: px(62), borderBottomWidth: 1, borderColor: '#888888'},
  nameBar: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: px(10), height: px(70), borderBottomWidth: 1, borderColor: '#888888'},
  sheetWrap: {position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.18)'},
  sheet: {backgroundColor: '#ffffff', borderTopLeftRadius: px(28), borderTopRightRadius: px(28), borderWidth: 2, borderBottomWidth: 0, borderColor: BLACK, paddingHorizontal: px(22), paddingTop: px(10), paddingBottom: px(26)},
  handle: {width: px(56), height: px(5), borderRadius: px(3), backgroundColor: '#999999', marginBottom: px(8)},
  sheetTitle: {fontSize: px(17), color: '#555555'},
  seg: {flexDirection: 'row', alignSelf: 'stretch', backgroundColor: '#ececec', borderRadius: px(33), padding: px(4), height: px(66)}, // same height as the round buttons
  segItem: {flex: 1, borderRadius: px(29), alignItems: 'center', justifyContent: 'center'},
  segOn: {backgroundColor: '#ffffff', borderWidth: 2, borderColor: BLACK},
  segText: {fontSize: px(17), color: BLACK},
  tile: {alignSelf: 'stretch'},
  tileLabel: {fontSize: px(14), color: '#555555', marginTop: px(6), textAlign: 'center'},
  round: {width: px(66), height: px(66), borderRadius: px(33), backgroundColor: '#ececec', alignItems: 'center', justifyContent: 'center'},
  roundText: {fontSize: px(28), color: BLACK},
  searchRow: {paddingHorizontal: px(16), paddingTop: px(14), paddingBottom: px(10)},
  searchBox: {height: px(54), flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderColor: BLACK, borderRadius: px(27), paddingHorizontal: px(16)},
  searchGlyph: {fontSize: px(24), color: BLACK, marginRight: px(8)},
  searchInput: {flex: 1, fontSize: px(19), color: BLACK, paddingVertical: 0},
  searchClear: {fontSize: px(20), color: BLACK, paddingHorizontal: px(6)},
  welcome: {borderWidth: 2, borderColor: BLACK, borderRadius: px(16), padding: px(18), marginTop: px(6)},
  homeLabel: {fontSize: px(19), fontWeight: 'bold', color: BLACK, marginBottom: px(8)},
  chip: {flexDirection: 'row', alignItems: 'center', backgroundColor: '#ececec', borderRadius: px(18), paddingLeft: px(14), paddingRight: px(10), height: px(34), marginRight: px(8), marginBottom: px(6)},
  chipText: {fontSize: px(16), color: BLACK},
  chipX: {fontSize: px(14), color: '#555555', marginLeft: px(10)},
  volBadge: {position: 'absolute', left: px(4), bottom: px(4), backgroundColor: BLACK, borderRadius: px(6), paddingHorizontal: px(6), paddingVertical: px(1)},
  volBadgeText: {fontSize: px(12), color: '#ffffff', fontWeight: 'bold'},
  libChip: {flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: BLACK, borderRadius: px(12), paddingHorizontal: px(14), height: px(48), marginRight: px(10), marginBottom: px(10)},
  libChipText: {fontSize: px(18), color: BLACK, marginLeft: px(8)},
  taskHome: {width: px(76), height: px(50), borderRadius: px(25), borderWidth: 1.5, borderColor: BLACK},
  badge: {position: 'absolute', top: 0, right: 0, minWidth: px(20), height: px(20), borderRadius: px(10), backgroundColor: BLACK, borderWidth: 1.5, borderColor: '#ffffff', alignItems: 'center', justifyContent: 'center', paddingHorizontal: px(4)},
  badgeText: {fontSize: px(11), fontWeight: 'bold', color: '#ffffff'},
  chipsRow: {flexDirection: 'row', flexWrap: 'nowrap', overflow: 'hidden', paddingHorizontal: px(16), paddingVertical: px(12)},
  fchip: {borderWidth: 1.5, borderColor: '#bbbbbb', borderRadius: px(20), paddingHorizontal: px(16), height: px(38), justifyContent: 'center', marginRight: px(8), backgroundColor: '#f4f4f4'},
  fchipText: {fontSize: px(16), color: BLACK},
  card: {backgroundColor: '#efefef', borderRadius: px(14), padding: px(8), borderWidth: 1, borderColor: '#dddddd'},
  cardTitle: {fontSize: px(16), fontWeight: 'bold', color: BLACK, marginTop: px(6)},
  cardSub: {fontSize: px(13), color: '#666666', marginTop: px(1)},
  filterBtn: {width: px(54), height: px(54), borderRadius: px(27), borderWidth: 2, borderColor: BLACK, alignItems: 'center', justifyContent: 'center', marginLeft: px(10)},
  secHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: px(50)}, // room above and below the round buttons
  secTitle: {fontSize: px(20), fontWeight: 'bold', color: BLACK},
  secSub: {fontWeight: 'normal', color: '#777777'},
  viewAll: {fontSize: px(16), color: '#444444', textDecorationLine: 'underline', marginLeft: px(12)},
  miniArrow: {width: px(38), height: px(32), borderRadius: px(16), borderWidth: 1.5, borderColor: BLACK, alignItems: 'center', justifyContent: 'center', marginLeft: px(6)},
  miniArrowText: {fontSize: px(22), lineHeight: px(26), fontWeight: 'bold', color: BLACK},
  genrePanel: {backgroundColor: '#f2f2f2', borderRadius: px(18), padding: px(10), borderWidth: 1, borderColor: '#dddddd'},
  postit: {borderWidth: 1, borderColor: '#555555', alignItems: 'center', justifyContent: 'center', transform: [{rotate: '-5deg'}]},
  postitFold: {position: 'absolute', right: 0, bottom: 0, width: 0, height: 0, borderLeftWidth: px(12), borderTopWidth: px(12), borderLeftColor: 'transparent', borderTopColor: '#999999'},
  postitNum: {fontSize: px(20), lineHeight: px(22), fontWeight: 'bold', color: BLACK},
  postitLabel: {fontSize: px(11), color: BLACK},
  noteMarkNum: {fontSize: px(16), lineHeight: px(19), fontWeight: 'bold', color: BLACK},
  board: {alignSelf: 'center', marginTop: px(10), backgroundColor: '#e9e4d8', borderRadius: px(14), borderWidth: 1.5, borderColor: '#9a917f', padding: px(6)},
  statTile: {flex: 1, marginHorizontal: px(5), borderWidth: 2, borderColor: BLACK, borderRadius: px(16), paddingVertical: px(12), paddingHorizontal: px(10), alignItems: 'center'},
  statNum: {fontSize: px(36), fontWeight: 'bold', color: BLACK},
  statLabel: {fontSize: px(14), color: '#333333', textAlign: 'center', marginTop: px(2)},
  profCard: {borderWidth: 2, borderColor: BLACK, borderRadius: px(16), padding: px(14)},
  profLink: {flex: 1, flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderColor: BLACK, borderRadius: px(16), padding: px(14)},
  wishRow: {flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: '#bbbbbb', paddingVertical: px(12)},
  wishSpine: {width: px(56), height: px(78), borderRadius: px(8), borderWidth: 2, borderColor: BLACK, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center'},
  fab: {position: 'absolute', right: px(24), bottom: TASK_H + px(84), width: px(66), height: px(66), borderRadius: px(33), backgroundColor: BLACK, alignItems: 'center', justifyContent: 'center'},
  boardSlot: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  sticky: {padding: px(14), paddingTop: px(20), borderWidth: 1, borderColor: '#6d6658', borderRadius: px(3), shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 3, shadowOffset: {width: 2, height: 3}, elevation: 3},
  stickyNew: {borderWidth: 2, borderStyle: 'dashed', borderColor: '#6d6658', borderRadius: px(6), alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.5)'},
  stickyTitle: {fontSize: px(19), fontWeight: 'bold', color: BLACK, marginBottom: px(4)},
  stickyText: {fontSize: px(17), lineHeight: px(25), color: BLACK},
  stickyDate: {position: 'absolute', right: px(10), bottom: px(6), fontSize: px(12), color: '#333333'},
  pin: {position: 'absolute', top: px(5), alignSelf: 'center', left: '50%', marginLeft: -px(7), width: px(14), height: px(14), borderRadius: px(7), backgroundColor: '#3a3a3a'},
  pickMark: {position: 'absolute', right: px(8), top: px(8), width: px(34), height: px(34), borderRadius: px(17), borderWidth: 2.5, borderColor: BLACK, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center'},
  boardBar: {height: px(96), flexDirection: 'row', alignItems: 'center', justifyContent: 'center'},
  modalWrap: {position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.18)', justifyContent: 'center', alignItems: 'center'},
  modal: {width: W - px(60), backgroundColor: '#ffffff', borderRadius: px(22), borderWidth: 2, borderColor: BLACK, padding: px(18)},
  modalHead: {flexDirection: 'row', alignItems: 'center', marginBottom: px(14)},
  modalTitle: {fontSize: px(22), fontWeight: 'bold', color: BLACK},
  noteTab: {flex: 1, height: px(44), borderWidth: 1.5, borderColor: '#777777', borderRadius: px(6), alignItems: 'center', justifyContent: 'center', marginRight: px(6), paddingHorizontal: px(4)},
  noteTabOn: {borderWidth: 3, borderColor: BLACK},
  noteTabText: {fontSize: px(14), color: BLACK, fontWeight: 'bold'},
  noteBig: {borderWidth: 1, borderColor: '#555555', padding: px(18), borderRadius: px(4)},
  noteTitle: {fontSize: px(21), fontWeight: 'bold', color: BLACK, marginBottom: px(8)},
  noteText: {fontSize: px(19), lineHeight: px(28), color: BLACK},
  noteTitleInput: {fontSize: px(20), fontWeight: 'bold', color: BLACK, borderBottomWidth: 1.5, borderColor: '#555555', paddingVertical: px(6), marginBottom: px(8)},
  noteTextInput: {flex: 1, fontSize: px(19), lineHeight: px(28), color: BLACK, textAlignVertical: 'top'},
  swatch: {width: px(42), height: px(42), borderRadius: px(21), borderWidth: 1.5, borderColor: BLACK, alignItems: 'center', justifyContent: 'center'},
  iconRing: {borderWidth: 1.5, borderColor: BLACK, backgroundColor: '#ffffff'},
  headerName: {fontSize: px(22), fontWeight: 'bold', color: BLACK, marginRight: px(4), maxWidth: W - px(300)},
  markBadge: {position: 'absolute', right: px(6), top: px(6), backgroundColor: BLACK, borderRadius: px(6), paddingHorizontal: px(6), paddingVertical: px(2)},
  noteTabPlus: {flexGrow: 0, flexShrink: 0, flexBasis: px(52), width: px(52), borderStyle: 'dashed', backgroundColor: '#ffffff', marginRight: 0},
  brand: {position: 'absolute', top: 0, left: 0, right: 0, height: px(64), flexDirection: 'row', alignItems: 'center', justifyContent: 'center'},
  brandText: {fontSize: px(24), fontWeight: 'bold', color: BLACK, marginLeft: px(10)},
  newBadge: {position: 'absolute', left: 0, top: px(6), backgroundColor: BLACK, paddingHorizontal: px(6), paddingVertical: px(1), borderTopRightRadius: px(6), borderBottomRightRadius: px(6)},
  newBadgeText: {fontSize: px(11), fontWeight: 'bold', color: '#ffffff', letterSpacing: 1},
  libCard: {flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: BLACK, borderRadius: px(14), padding: px(12), marginBottom: px(12)},
  libIcon: {width: px(56), height: px(56), borderRadius: px(12), backgroundColor: '#ececec', alignItems: 'center', justifyContent: 'center', marginRight: px(14)},
  toolbar: {height: px(60), flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: px(16)},
  pagerName: {fontSize: px(15), fontWeight: 'bold', color: BLACK},
  colHead: {fontSize: px(21), fontWeight: 'bold', color: BLACK},
  pageBox: {minWidth: px(38), height: px(42), paddingHorizontal: px(5), marginHorizontal: px(2), borderWidth: 2, borderColor: BLACK, borderRadius: px(8), alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff'},
  pageBoxText: {fontSize: px(17), fontWeight: 'bold', color: BLACK},
  inPanel: {position: 'absolute', left: px(8), right: px(8), bottom: px(8), backgroundColor: '#ffffff', borderWidth: 2.5, borderColor: BLACK, borderRadius: px(16), padding: px(14)},
  padKey: {flex: 1, height: px(52), marginHorizontal: px(4), borderWidth: 2, borderColor: BLACK, borderRadius: px(10), alignItems: 'center', justifyContent: 'center'},
  padKeyText: {fontSize: px(24), fontWeight: 'bold', color: BLACK},
  padShow: {flexDirection: 'row', alignItems: 'baseline', borderWidth: 2, borderColor: BLACK, borderRadius: px(10), paddingHorizontal: px(14), paddingVertical: px(6), marginVertical: px(10)},
  padNum: {fontSize: px(30), fontWeight: 'bold', color: BLACK, minWidth: px(20)},
  padRow: {flexDirection: 'row', marginHorizontal: -px(4), marginBottom: px(8)},
  rTabs: {flexDirection: 'row', alignItems: 'center', height: px(52)},
  rTab: {height: px(40), paddingHorizontal: px(16), borderWidth: 2, borderColor: BLACK, borderRadius: px(20), alignItems: 'center', justifyContent: 'center', marginRight: px(8)},
  rTabText: {fontSize: px(17), fontWeight: 'bold', color: BLACK},
  chRow: {height: px(46), flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: BLACK, borderRadius: px(10), paddingLeft: px(12), paddingRight: px(4), backgroundColor: '#ffffff'},
  chRowRead: {backgroundColor: '#dddddd'},
  chRowHere: {borderWidth: 3},
  chText: {flex: 1, fontSize: px(16), color: BLACK},
  chSide: {fontSize: px(13), color: '#555555', marginLeft: px(6)},
  chHere: {backgroundColor: BLACK, borderRadius: px(10), paddingHorizontal: px(8), paddingVertical: px(2), marginLeft: px(6)},
  chNote: {marginLeft: px(14), borderLeftWidth: 3, borderColor: BLACK, backgroundColor: '#f2f2f2', paddingHorizontal: px(10), justifyContent: 'center', borderTopRightRadius: px(8), borderBottomRightRadius: px(8)},
  volDiv: {flexDirection: 'row', alignItems: 'center', height: px(36)},
  progBar: {height: px(12), borderWidth: 2, borderColor: BLACK, borderRadius: px(6), overflow: 'hidden', marginTop: px(6)},
  bubble: {position: 'absolute', top: 0, right: 0, minWidth: px(22), height: px(22), borderRadius: px(11), backgroundColor: BLACK, borderWidth: 2, borderColor: '#ffffff', alignItems: 'center', justifyContent: 'center', paddingHorizontal: px(4)},
  bubbleText: {color: '#ffffff', fontSize: px(12), fontWeight: 'bold'},
  bodyText: {fontSize: px(18), lineHeight: px(27), color: BLACK},
  volHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: px(56)},
  volRow: {minHeight: px(42), paddingVertical: px(6), flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: BLACK, borderRadius: px(8), paddingHorizontal: px(12)},
  volRowText: {fontSize: px(18), fontWeight: 'bold', color: BLACK, marginRight: px(10)},
  volName: {flex: 1, fontSize: px(17), color: BLACK},
  volCell: {height: px(74), borderWidth: 1.5, borderColor: BLACK, borderRadius: px(8), alignItems: 'center', justifyContent: 'center', paddingHorizontal: px(4)},
  volCellText: {fontSize: px(17), fontWeight: 'bold', color: BLACK},
  volCellSub: {fontSize: px(12), color: '#333333', marginTop: px(2), textAlign: 'center'},
  kindTabs: {flexDirection: 'row', flexWrap: 'wrap', marginTop: px(10), marginBottom: px(6)},
  quickRow: {height: px(48), flexDirection: 'row', alignItems: 'center', paddingHorizontal: px(12), borderBottomWidth: 1, borderColor: '#888888', overflow: 'hidden'},
  letterHeadText: {color: BLACK, fontSize: px(16), fontWeight: 'bold', minWidth: px(14)},
  letterLine: {flex: 1, height: 1, backgroundColor: '#b0b0b0', marginLeft: px(8), marginRight: px(4)}, // a letter, then a long line: A ————
  fChip: {height: px(28), borderWidth: 1.5, borderColor: BLACK, borderRadius: px(14), paddingHorizontal: px(8), marginRight: px(4), justifyContent: 'center', backgroundColor: '#ffffff', flexShrink: 1},
  fChipText: {fontSize: px(13), color: BLACK},
  fChipCount: {fontSize: px(11), color: '#555555'},
  azKey: {width: '22%', height: px(52), marginBottom: px(8), borderWidth: 2, borderColor: BLACK, borderRadius: px(10), alignItems: 'center', justifyContent: 'center'},
  azKeyText: {fontSize: px(22), fontWeight: 'bold', color: BLACK},
  kindTab: {flex: 1, borderWidth: 1.5, borderColor: BLACK, paddingVertical: px(5), alignItems: 'center', marginRight: px(4), borderRadius: px(6)},
  kindTabText: {fontSize: px(17), fontWeight: 'bold', color: BLACK},
  choice: {flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: BLACK, borderRadius: px(10), padding: px(14), marginBottom: px(12)},
  radio: {width: px(24), height: px(24), borderRadius: px(12), borderWidth: 2, borderColor: BLACK, marginRight: px(14)},
  choiceText: {fontSize: px(20), fontWeight: 'bold', color: BLACK},
  overlay: {position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.88)', justifyContent: 'center', padding: px(40)},
  dialog: {backgroundColor: '#ffffff', borderWidth: 3, borderColor: BLACK, borderRadius: px(14), padding: px(24)},
});
