#!/usr/bin/env python3
"""Собирает шрифт эмодзи приложения и таблицы к нему.

    python3 -m venv env && env/bin/pip install pillow fonttools imagequant pyoxipng
    env/bin/python scripts/emoji-font.py <рабочая папка>

Картинки: Microsoft Fluent Emoji 3D (MIT), чего там нет (флаги, семьи, новое) — Google Noto Emoji 3D
(OFL 1.1; тексты — assets/emoji/LICENSE.txt). В рабочую папку скачиваются недостающие. На выходе:
  assets/emoji/emoji.ttf         — CBDT, для Android и браузера (так же устроен системный шрифт эмодзи Android);
  assets/emoji/emoji.ios.ttf     — sbix (так же устроен системный шрифт эмодзи iOS);
  src/lib/emojiData.ts           — что есть в шрифте и группы панели.
"""
import io, json, os, re, subprocess, sys
from concurrent.futures import ProcessPoolExecutor
from urllib.parse import quote
from urllib.request import urlopen

import imagequant
import oxipng
from fontTools.fontBuilder import FontBuilder
from fontTools.otlLib.builder import buildLigatureSubstSubtable
from fontTools.ttLib import newTable
from fontTools.ttLib.tables import otTables as ot
from fontTools.ttLib.tables.BitmapGlyphMetrics import SmallGlyphMetrics
from fontTools.ttLib.tables.C_B_D_T_ import cbdt_bitmap_format_17
from fontTools.ttLib.tables.E_B_L_C_ import BitmapSizeTable, SbitLineMetrics, Strike, eblc_index_sub_table_1
from fontTools.ttLib.tables._g_l_y_f import Glyph, GlyphCoordinates
from fontTools.ttLib.tables.ttProgram import Program
from fontTools.ttLib.tables.sbixGlyph import Glyph as SbixGlyph
from fontTools.ttLib.tables.sbixStrike import Strike as SbixStrike
from PIL import Image

WORK = sys.argv[1]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PX, PPEM, UPEM = 112, 96, 2048  # картинка 112 px при кегле 96: эмодзи чуть крупнее букв (1,17)
TOP = 90                        # верх картинки над базовой линией: середина эмодзи — на середине прописных
ASC, DESC = 1900, -500          # как у Roboto: строка с эмодзи той же высоты
FLUENT = 'https://raw.githubusercontent.com/microsoft/fluentui-emoji/main/'
NOTO = 'https://raw.githubusercontent.com/googlefonts/noto-emoji/main/3D/png/128/'
VS, ZWJ, CAP = '\ufe0f', '\u200d', '\u20e3'
TONE = re.compile('[\U0001F3FB-\U0001F3FF]')
# без U+FE0F это обычные знаки текста («Ромашка™», «A → B»): эмодзи — только с ним
TEXT = '©®™‼⁉ℹ↔↕↖↗↘↙↩↪Ⓜ▪▫▶◀◻◼♀♂♾⚕⚧➡⬅⬆⬇⤴⤵〰〽㊗㊙♟⚛✡☸☯✝☦☪☮'

norm = lambda s: s.replace(VS, '')
file = lambda e: '-'.join('%x' % ord(c) for c in e)


def fetch(url, name):
    p = os.path.join(WORK, name)
    if not os.path.exists(p):
        with urlopen(url) as r, open(p, 'wb') as f:
            f.write(r.read())
    return p


def unicode_rows():
    """(группа, подгруппа, эмодзи, имя) — всё, что рекомендует Юникод."""
    g = sg = ''
    for l in open(fetch('https://unicode.org/Public/emoji/latest/emoji-test.txt', 'emoji-test.txt'), encoding='utf8'):
        if l.startswith('# group:'): g = l.split(':', 1)[1].strip()
        elif l.startswith('# subgroup:'): sg = l.split(':', 1)[1].strip()
        elif '; fully-qualified' in l:
            m = re.search(r'# (\S+) E[\d.]+ (.+)$', l.split(';', 1)[1].strip())
            yield g, sg, m.group(1), m.group(2)


def fluent_paths(rows):
    key = lambda n: re.sub(r'\s+', ' ', re.sub(r"[:“”’'.]", '', n.lower()).replace('-', ' ')).strip()
    tones = {'light skin tone': 'Light', 'medium-light skin tone': 'Medium-Light', 'medium skin tone': 'Medium',
             'medium-dark skin tone': 'Medium-Dark', 'dark skin tone': 'Dark'}
    alias = {'smiling face with open hands': 'hugging face', 'enraged face': 'pouting face', 'face with crossed out eyes': 'knocked out face',
             'red triangle pointed up': 'red triangle', 'phoenix': 'phoenix bird', 'black bird': 'blackbird', 'person blond hair': 'person blonde hair',
             'man blond hair': 'man blonde hair', 'woman blond hair': 'woman blonde hair', 'deaf man': 'man deaf', 'deaf woman': 'woman deaf',
             'deaf person': 'person deaf', 'men with bunny ears': 'man with bunny ears', 'women with bunny ears': 'woman with bunny ears',
             'people with bunny ears': 'person with bunny ears', 'men wrestling': 'man wrestling', 'women wrestling': 'woman wrestling',
             'people wrestling': 'person wrestling', 'merman': 'man merpeople', 'mermaid': 'woman merpeople', 'merperson': 'person merpeople',
             **{f'{x} button (blood type)': f'{x} button blood type' for x in ('a', 'b', 'ab', 'o')},
             **{x: 'person ' + x for x in 'superhero supervillain mage fairy vampire elf genie zombie'.split()}}
    have = {}
    tree = json.load(open(fetch('https://api.github.com/repos/microsoft/fluentui-emoji/git/trees/main?recursive=1', 'tree.json')))['tree']
    for p in (x['path'] for x in tree):
        c = p.split('/')
        if p.endswith('.png') and '/3D/' in p:
            have[key(c[1]), '' if len(c) == 4 or c[2] == 'Default' else c[2]] = p
    out = {}
    for _, _, e, name in rows:
        m, base, tone = re.match(r'(.+?): (.+)$', name), name, ''
        if m:
            parts = [x.strip() for x in m.group(2).split(',')]
            ts = [x for x in parts if x in tones]
            if len(ts) > 1: continue
            if ts: tone, base = tones[ts[0]], ' '.join([m.group(1), *(x for x in parts if x not in tones)])
        k = key(base)
        if p := have.get((alias.get(k, k), tone)): out[norm(e)] = p
    return out


def picture(a):
    path, colors = a
    im = Image.open(path).convert('RGBA')
    im = im.resize((PX, PX), Image.LANCZOS)
    o = io.BytesIO()
    imagequant.quantize_pil_image(im, dithering_level=0.0, max_colors=colors).save(o, 'PNG', optimize=True)
    return oxipng.optimize_from_memory(o.getvalue(), level=5, strip=oxipng.StripChunks.all())


rows = list(unicode_rows())
fluent = fluent_paths(rows)
hand = {norm(e) for g, sg, e, _ in rows if g == 'People & Body' and (sg.startswith('hand') or sg == 'body-parts')}
want = [norm(e) for g, _, e, _ in rows if not TONE.search(e) or (norm(e) in hand and ZWJ not in e)]
parts = [chr(c) for c in (*range(0x1F1E6, 0x1F200), *range(0x1F3FB, 0x1F400), *range(0x1F9B0, 0x1F9B4))]  # буквы флагов, оттенки, волосы: видны, только если не сложились

os.makedirs(WORK + '/png', exist_ok=True)
jobs, src = [], {}
for e in want + parts:
    n = f'{WORK}/png/{file(e)}.png'
    noto = NOTO + 'emoji_u' + '_'.join('%04x' % ord(c) for c in e) + '.png'
    src[e] = n
    if not os.path.exists(n): jobs.append(f'url = "{FLUENT + quote(fluent[e]) if e in fluent else noto}"\noutput = "{n}"')
if jobs:
    open(WORK + '/dl.txt', 'w').write('\n'.join(jobs))
    subprocess.run(['curl', '-sfL', '--parallel', '--parallel-max', '24', '--retry', '3', '-K', WORK + '/dl.txt'], check=True)
with ProcessPoolExecutor(3) as ex:
    png = dict(zip(src, ex.map(picture, [(p, 64 if TONE.search(e) or e not in fluent else 128) for e, p in src.items()], chunksize=16)))

# --- глифы ---
gid = lambda e: 'u' + '_'.join('%X' % ord(c) for c in e)
tags = {c for e in want for c in e if 0xE0000 <= ord(c)}
blank = [ZWJ, VS, *sorted(tags)]
pics = [*want, *parts]
order = ['.notdef', *map(gid, blank), *map(gid, pics)]
CAPS = '0123456789#*'
pua = {e: chr(0xF0000 + CAPS.index(e[0])) for e in want if e.endswith(CAP)}  # цифр в шрифте быть не должно: см. ниже
single = [e for e in pics if len(e) == 1]
cmap = {ord(e): gid(e) for e in [*blank, *single] if e not in TEXT}
cmap.update({ord(c): gid(e) for e, c in pua.items()})
uvs = [(ord(e), 0xFE0F, gid(e)) for e in single]
adv = round(PX / PPEM * UPEM)
widths = {n: (0, 0) for n in order}
widths.update({gid(e): (adv, 0) for e in pics})


def ligatures():
    lig = {}
    for e in want:
        # цифра в cmap превратила бы в пустоту все цифры поля ввода — цифры в рамке живут в PUA
        if len(e) > 1 and e not in pua: lig[tuple(gid(c) for c in e)] = gid(e)
    for c in {c for e in lig for c in e}: assert c in widths, c
    g = newTable('GSUB'); t = g.table = ot.GSUB(); t.Version = 0x00010000
    ls = ot.LangSys(); ls.LookupOrder, ls.ReqFeatureIndex, ls.FeatureIndex, ls.FeatureCount = None, 0xFFFF, [0], 1
    sr = ot.ScriptRecord(); sr.ScriptTag = 'DFLT'; sr.Script = ot.Script(); sr.Script.DefaultLangSys, sr.Script.LangSysRecord = ls, []
    t.ScriptList = ot.ScriptList(); t.ScriptList.ScriptRecord = [sr]
    fr = ot.FeatureRecord(); fr.FeatureTag = 'ccmp'; fr.Feature = ot.Feature(); fr.Feature.FeatureParams, fr.Feature.LookupListIndex = None, [0]
    t.FeatureList = ot.FeatureList(); t.FeatureList.FeatureRecord = [fr]
    lk = ot.Lookup(); lk.LookupType, lk.LookupFlag, lk.SubTable = 4, 0, [buildLigatureSubstSubtable(lig)]
    t.LookupList = ot.LookupList(); t.LookupList.Lookup = [lk]
    return g


def base(outlines):
    fb = FontBuilder(UPEM, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap(cmap, uvs=uvs)
    # fontTools пишет такие пары «как в cmap» одним диапазоном, а больше 256 подряд в него не лезет
    next(x for x in fb.font['cmap'].tables if x.format == 14).uvsDict = {0xFE0F: [(cp, g) for cp, _, g in uvs]}
    if outlines:
        # iOS рисует картинку в рамке контура — контур из двух точек: сам невидим, рамку даёт
        def box(e):
            g = Glyph(); g.numberOfContours = 1; g.endPtsOfContours = [1]
            g.coordinates = GlyphCoordinates([(0, round((TOP - PX) / PPEM * UPEM)), (adv, round(TOP / PPEM * UPEM))])
            g.flags = bytearray([1, 1]); g.program = Program(); g.program.fromBytecode(b'')
            return g
        glyphs = {n: Glyph() for n in order}
        for g in glyphs.values(): g.numberOfContours = 0
        glyphs.update({gid(e): box(e) for e in pics})
        fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics(widths)
    fb.setupHorizontalHeader(ascent=ASC, descent=DESC)
    fb.setupNameTable({'familyName': 'ChatEmoji', 'styleName': 'Regular', 'uniqueFontIdentifier': 'ChatEmoji', 'fullName': 'ChatEmoji', 'psName': 'ChatEmoji', 'version': 'Version 1.0',
                       'licenseDescription': 'Microsoft Fluent Emoji (MIT), Google Noto Emoji (OFL 1.1)', 'licenseInfoURL': 'https://scripts.sil.org/OFL'})
    fb.setupOS2(sTypoAscender=ASC, sTypoDescender=DESC, sTypoLineGap=0, usWinAscent=ASC, usWinDescent=-DESC)
    fb.setupPost(keepGlyphNames=False)
    f = fb.font
    f['head'].xMin, f['head'].yMin, f['head'].xMax, f['head'].yMax = 0, DESC, adv, ASC
    f['GSUB'] = ligatures()
    return f


def android(path):
    f = base(False)
    del f['maxp']; f['maxp'] = newTable('maxp'); f['maxp'].tableVersion, f['maxp'].numGlyphs = 0x00005000, len(order)
    st = Strike(); b = st.bitmapSizeTable = BitmapSizeTable()
    b.colorRef, b.ppemX, b.ppemY, b.bitDepth, b.flags = 0, PPEM, PPEM, 32, 1
    for d in ('hori', 'vert'):
        m = SbitLineMetrics()
        m.ascender, m.descender, m.widthMax = TOP, TOP - PX, PX
        for k in ('caretSlopeNumerator', 'caretSlopeDenominator', 'caretOffset', 'minOriginSB', 'minAdvanceSB', 'maxBeforeBL', 'minAfterBL', 'pad1', 'pad2'): setattr(m, k, 0)
        setattr(b, d, m)
    names = [gid(e) for e in pics]
    b.startGlyphIndex, b.endGlyphIndex = f.getGlyphID(names[0]), f.getGlyphID(names[-1])
    ix = eblc_index_sub_table_1(b'', f); ix.names, ix.indexFormat, ix.imageFormat = names, 1, 17
    ix.firstGlyphIndex, ix.lastGlyphIndex = b.startGlyphIndex, b.endGlyphIndex
    st.indexSubTables = [ix]
    data = {}
    for e in pics:
        g = cbdt_bitmap_format_17(b'', f); g.metrics = SmallGlyphMetrics()
        g.metrics.height = g.metrics.width = g.metrics.Advance = PX; g.metrics.BearingX, g.metrics.BearingY = 0, TOP
        g.imageData = png[e]; data[gid(e)] = g
    f['CBLC'] = newTable('CBLC'); f['CBLC'].version, f['CBLC'].strikes = 3.0, [st]
    f['CBDT'] = newTable('CBDT'); f['CBDT'].version, f['CBDT'].strikeData = 3.0, [data]
    f.save(path)


def ios(path):
    f = base(True)
    st = SbixStrike(ppem=PPEM, resolution=72)
    st.glyphs = {n: SbixGlyph(glyphName=n) for n in order}
    for e in pics: st.glyphs[gid(e)] = SbixGlyph(glyphName=gid(e), graphicType='png ', imageData=png[e], originOffsetX=0, originOffsetY=TOP - PX)
    f['sbix'] = newTable('sbix'); f['sbix'].version, f['sbix'].flags, f['sbix'].strikes = 1, 1, {PPEM: st}
    f.save(path)


OUT = ROOT + '/assets/emoji/'
android(OUT + 'emoji.ttf'); ios(OUT + 'emoji.ios.ttf')

# --- панель: порядок Юникода, флаги — сначала соседи ---
UNI = {'Animals & Nature': 'Природа', 'Food & Drink': 'Еда', 'Activities': 'Занятия', 'Travel & Places': 'Поездки', 'Objects': 'Предметы', 'Symbols': 'Знаки', 'Flags': 'Флаги'}
ICON = {'Смайлы': 'happy-outline', 'Сердца': 'heart-outline', 'Жесты': 'hand-left-outline', 'Люди': 'people-outline', 'Природа': 'leaf-outline', 'Еда': 'fast-food-outline',
        'Занятия': 'football-outline', 'Поездки': 'car-outline', 'Предметы': 'bulb-outline', 'Знаки': 'checkmark-circle-outline', 'Флаги': 'flag-outline'}
panel = {k: [] for k in ICON}
for g, sg, e, _ in rows:
    if TONE.search(e): continue
    if g == 'Smileys & Emotion': panel['Сердца' if sg in ('heart', 'emotion') else 'Смайлы'].append(e)
    elif g == 'People & Body':
        if norm(e) in hand: panel['Жесты'].append(e)
        elif '♀' not in e and '♂' not in e and sg != 'family' and '➡' not in e: panel['Люди'].append(e)
    elif g in UNI: panel[UNI[g]].append(e)
NEAR = '🇷🇺 🇧🇾 🇰🇿 🇺🇿 🇰🇬 🇹🇯 🇦🇲 🇦🇿 🇬🇪 🇲🇩 🇹🇲 🇨🇳 🇹🇷'.split()
panel['Флаги'].sort(key=lambda e: (NEAR.index(e) if e in NEAR else 99 if len(norm(e)) != 2 or ord(e[0]) < 0x1F1E6 or ord(e[0]) > 0x1F1FF else 100))

anim = sorted(x[:-5] for x in os.listdir(ROOT + '/assets/emoji-anim') if x.endswith('.webp'))
q = lambda s: "'" + s + "'"
with open(ROOT + '/src/lib/emojiData.ts', 'w', encoding='utf8') as o:
    o.write('// Собрано scripts/emoji-font.py — руками не править. Ключ — эмодзи без U+FE0F: сервер и клавиатуры\n// присылают его и с ним, и без него.\n\n')
    o.write('export const EMOJI_GROUPS: { title: string; icon: string; list: string[] }[] = [\n')
    for t, l in panel.items(): o.write(f"  {{ title: '{t}', icon: '{ICON[t]}', list: '{' '.join(l)}'.split(' ') }},\n")
    o.write('];\n\n/** Всё, что есть в шрифте. */\n' + f"export const EMOJI_KEYS = '{' '.join(want)}';\n\n")
    o.write('/** Эмодзи только с U+FE0F: без него это обычный знак текста («Ромашка™»). */\n' + f"export const EMOJI_TEXT = '{TEXT}';\n\n")
    o.write('export const EMOJI_ANIMATED: Record<string, number> = {\n')
    for n in anim: o.write(f"  {q(''.join(chr(int(h, 16)) for h in n.split('-')))}: require('../../assets/emoji-anim/{n}.webp'),\n")
    o.write('};\n')
print({t: len(l) for t, l in panel.items()}, 'в шрифте', len(want), 'МБ', [round(os.path.getsize(OUT + x) / 1e6, 2) for x in ('emoji.ttf', 'emoji.ios.ttf')])
