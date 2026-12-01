import { PluginNative } from "@utils/types";

export const FONTS = [
    { alias: "mplus", family: "M PLUS Rounded 1c", axes: "wght@400;700" },
    { alias: "dela", family: "Dela Gothic One" },
    { alias: "dot", family: "DotGothic16" },
    { alias: "pop", family: "Hachi Maru Pop" },
    { alias: "rampart", family: "Rampart One" },
    { alias: "reggae", family: "Reggae One" },
    { alias: "rocknroll", family: "RocknRoll One" },
    { alias: "serif", family: "Zen Old Mincho", axes: "wght@400;700" },
    { alias: "yuji", family: "Yuji Syuku" },
    { alias: "yusei", family: "Yusei Magic" },
    { alias: "inconsolata", family: "Inconsolata", axes: "wght@400;700" },
    { alias: "exo2", family: "Exo 2", axes: "ital,wght@0,400;0,700;1,400;1,700" },
    { alias: "bruno", family: "Bruno Ace SC" },
    { alias: "castoro", family: "Castoro Titling" },
    { alias: "poltawski", family: "Poltawski Nowy", axes: "ital,wght@0,400;0,700;1,400;1,700" },
    { alias: "vina", family: "Vina Sans" },
    { alias: "script", family: "Dancing Script", axes: "wght@400;700" },
];

export const EFFECTS = [
    { alias: "glass", name: "Glass", filter: "none", tint: 0.25, icon: "M6 3h12l4 6-10 13L2 9ZM11 3 8 9l4 13 4-13-3-6M2 9h20" },
    { alias: "blur", name: "Blur", filter: "blur(24px)", tint: 0.5, icon: "M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z" },
    { alias: "dim", name: "Dim", filter: "none", tint: 0.6, icon: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" },
    { alias: "mono", name: "Mono", filter: "grayscale(1)", tint: 0.55, icon: "M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M12 18a6 6 0 0 0 0-12v12z" },
];

export const PLACES = [
    { alias: "below", name: "Below", icon: "M12 5v14M19 12l-7 7-7-7" },
    { alias: "top", name: "Top", icon: "M5 3h14M18 13l-6-6-6 6M12 7v14" },
    { alias: "bottom", name: "Bottom", icon: "M12 17V3M6 11l6 6 6-6M19 21H5" },
];

export const EMOJI_BASE = 0xE000;
const EMOJI = /[\uE000-\uF8FF]/g;

export interface QuoteStyle {
    font: string;
    bold: boolean;
    italic: boolean;
    light: boolean;
    color: boolean;
    flip: boolean;
    vertical: boolean;
    server: boolean;
    banner: boolean;
    effect: string;
    emojis: boolean;
    stickers: boolean;
    images: boolean;
    reply: boolean;
    credit: boolean;
    place: string;
}

export type Media = { image: ImageBitmap; end: number; }[];

export interface QuoteContent {
    avatar: ImageBitmap;
    serverAvatar?: ImageBitmap;
    banner?: ImageBitmap;
    serverBanner?: ImageBitmap;
    text: string;
    emojis: { name: string; image?: ImageBitmap; }[];
    stickers: Media[];
    images: Media[];
    reply?: { name: string; text: string; avatar?: ImageBitmap; image?: ImageBitmap; };
    name: string;
    username: string;
    quoter: string;
}

export const Native = VencordNative.pluginHelpers.Quote as PluginNative<typeof import("./native")>;

interface Font {
    family: string;
    axes?: string;
}

interface Face {
    family: string;
    url: string;
    ranges: number[][];
    descriptors: FontFaceDescriptors;
}

const UI_FONT: Font = { family: "Chakra Petch", axes: "wght@600" };
const sheets = new Map<string, Promise<Face[]>>();
const faces = new Map<string, Promise<FontFace>>();

function parseFaces(css: string): Face[] {
    return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].flatMap(([, body]) => {
        const get = (name: string) => body.match(new RegExp(`${name}:\\s*([^;]+)`))?.[1].trim();
        const family = get("font-family")?.replace(/^['"]|['"]$/g, "");
        const url = get("src")?.match(/url\(['"]?([^'")]+)/)?.[1];
        if (!family || !url) return [];
        const unicodeRange = get("unicode-range") ?? "U+0-10FFFF";
        const ranges = unicodeRange.split(",").map(range => {
            const [lo, hi = lo] = range.trim().slice(2).split("-");
            return [parseInt(lo.replaceAll("?", "0"), 16), parseInt(hi.replaceAll("?", "F"), 16)];
        });
        return [{ family, url, ranges, descriptors: { style: get("font-style") ?? "normal", weight: get("font-weight") ?? "400", unicodeRange } }];
    });
}

function pickFaces(list: Face[], sample: string) {
    const codes = new Set(Array.from(sample, c => c.codePointAt(0)!));
    const claimed = new Set<string>();
    return [...list].reverse().filter(face => {
        let used = false;
        for (const code of codes) {
            const key = `${face.descriptors.style} ${face.descriptors.weight} ${code}`;
            if (claimed.has(key) || !face.ranges.some(([lo, hi]) => code >= lo && code <= hi)) continue;
            claimed.add(key);
            used = true;
        }
        return used;
    });
}

function loadFace(face: Face) {
    let loaded = faces.get(face.url);
    if (!loaded) {
        loaded = Native.getFont(face.url).then(data => new FontFace(face.family, data, face.descriptors).load()).then(font => {
            document.fonts.add(font);
            return font;
        });
        loaded.catch(() => faces.delete(face.url));
        faces.set(face.url, loaded);
    }
    return loaded;
}

export async function loadFont(font: Font, sample?: string) {
    const url = "https://fonts.googleapis.com/css2?family=" + font.family.replaceAll(" ", "+") + (font.axes ? ":" + font.axes : "");
    let sheet = sheets.get(url);
    if (!sheet) {
        sheet = Native.getFont(url).then(data => parseFaces(new TextDecoder().decode(data)));
        sheet.catch(() => sheets.delete(url));
        sheets.set(url, sheet);
    }
    const list = await sheet;
    await Promise.all((sample === undefined ? list : pickFaces(list, sample)).map(loadFace));
}

export function unloadFonts() {
    for (const loaded of faces.values()) loaded.then(font => document.fonts.delete(font), () => { });
    faces.clear();
    sheets.clear();
}

function fontSpec(family: string, size: number, bold: boolean, italic: boolean) {
    return `${italic ? "italic " : ""}${bold ? 700 : 400} ${size}px "${family}", "M PLUS Rounded 1c", sans-serif`;
}

function cover(ctx: CanvasRenderingContext2D, image: ImageBitmap, x: number, y: number, w: number, h: number) {
    const scale = Math.max(w / image.width, h / image.height);
    ctx.drawImage(image, x + (w - image.width * scale) / 2, y + (h - image.height * scale) / 2, image.width * scale, image.height * scale);
}

function tile(ctx: CanvasRenderingContext2D, image: ImageBitmap, x: number, y: number, size: number, radius: number) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, size, size, radius);
    ctx.clip();
    cover(ctx, image, x, y, size, size);
    ctx.restore();
}

function clip(lines: string[], max: number) {
    return lines.length > max ? [...lines.slice(0, max - 1), lines[max - 1].replace(/.?$/u, "…")] : lines;
}

function wrap(text: string, maxWidth: number, measure: (s: string) => number) {
    const fits = (s: string) => measure(s) <= maxWidth;
    const lines: string[] = [];
    for (const paragraph of text.split("\n")) {
        let line = "";
        for (const token of paragraph.split(/(\s+)/)) {
            if (!token || fits(line + token)) {
                line += token;
                continue;
            }
            if (line.trim()) lines.push(line.trimEnd());
            let chars = [...token.trimStart()];
            while (chars.length && !fits(chars.join(""))) {
                let n = chars.length - 1;
                while (n > 1 && !fits(chars.slice(0, n).join(""))) n--;
                lines.push(chars.slice(0, n).join(""));
                chars = chars.slice(n);
            }
            line = chars.join("");
        }
        lines.push(line.trimEnd());
    }
    return lines;
}

export function shownMedia(content: QuoteContent, style: QuoteStyle) {
    return [...style.stickers ? content.stickers : [], ...style.images ? content.images : []];
}

function frameAt(media: Media, time: number) {
    const t = time % (media.at(-1)!.end || 1);
    return (media.find(f => t < f.end) ?? media[0]).image;
}

export async function renderQuote(content: QuoteContent, style: QuoteStyle, keepBase = false) {
    const font = FONTS.find(f => f.alias === style.font) ?? FONTS[0];
    const { family } = font;
    const [width, height] = style.vertical ? [720, 1280] : [1200, 630];
    const side = style.vertical ? width : height;
    const avatar = style.server && content.serverAvatar || content.avatar;
    const banner = style.banner ? style.server && content.serverBanner || content.banner : undefined;
    const effect = EFFECTS.find(e => e.alias === style.effect) ?? EFFECTS[0];
    const bg = style.light ? "#ffffff" : "#000000";
    const fg = style.light ? "#000000" : "#ffffff";
    const sub = banner ? fg + "b8" : style.light ? "#6b6b6b" : "#8a8a8a";

    const swapEmojis = (s: string) => s.replace(EMOJI, c => {
        const emoji = content.emojis[c.charCodeAt(0) - EMOJI_BASE];
        return style.emojis && emoji.image ? c : `:${emoji.name}:`;
    }).trim();
    const text = swapEmojis(content.text);
    const reply = style.reply ? content.reply : undefined;
    const replyText = reply ? swapEmojis(reply.text) : "";
    const credit = "Quoted by @" + content.quoter;

    const sample = text + content.name + content.username + credit + "“”-…" + (reply ? reply.name + replyText : "");
    await Promise.all([loadFont(UI_FONT), loadFont(font, sample), loadFont(FONTS[0], sample)]).catch(() => { });

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    if (banner) {
        ctx.filter = effect.filter;
        cover(ctx, banner, -48, -48, width + 96, height + 96);
        ctx.filter = "none";
        ctx.globalAlpha = effect.tint;
        ctx.fillRect(0, 0, width, height);
        ctx.globalAlpha = 1;
    }

    const avatarX = style.vertical ? 0 : style.flip ? width - side : 0;
    const avatarY = style.vertical && style.flip ? height - side : 0;
    const fadeStart = side * 0.45;
    const layer = document.createElement("canvas");
    layer.width = layer.height = side;
    const layerCtx = layer.getContext("2d")!;
    layerCtx.filter = style.color ? "none" : "grayscale(1)";
    layerCtx.drawImage(avatar, 0, 0, side, side);
    layerCtx.filter = "none";
    const fade = style.vertical
        ? style.flip
            ? layerCtx.createLinearGradient(0, side - fadeStart, 0, 0)
            : layerCtx.createLinearGradient(0, fadeStart, 0, side)
        : style.flip
            ? layerCtx.createLinearGradient(side - fadeStart, 0, 0, 0)
            : layerCtx.createLinearGradient(fadeStart, 0, side, 0);
    fade.addColorStop(0, "#000000");
    fade.addColorStop(1, "#00000000");
    layerCtx.globalCompositeOperation = "destination-in";
    layerCtx.fillStyle = fade;
    layerCtx.fillRect(0, 0, side, side);
    ctx.drawImage(layer, avatarX, avatarY);

    const area = style.vertical
        ? { x: 0, y: style.flip ? 0 : side, w: width, h: height - side }
        : { x: style.flip ? 0 : side, y: 0, w: width - side, h: height };

    if (banner && effect.alias === "glass") {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(area.x + 24, area.y + 24, area.w - 48, area.h - 48, 24);
        ctx.clip();
        ctx.filter = "blur(24px)";
        cover(ctx, banner, -48, -48, width + 96, height + 96);
        ctx.filter = "none";
        ctx.globalAlpha = 0.45;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
        ctx.strokeStyle = fg + "2e";
        ctx.stroke();
    }
    const pad = 48;
    const gap = 24;
    const inner = { x: area.x + pad, y: area.y + pad, w: area.w - pad * 2, h: area.h - pad * 2 };
    const nameSize = style.vertical ? 30 : 28;
    const userSize = style.vertical ? 20 : 18;
    const marksSize = 56;
    const rule = style.vertical ? 32 : 0;
    const footer = rule + nameSize * 1.4 + userSize * 1.4 * (style.credit ? 2 : 1);
    const header = style.vertical ? marksSize * 1.2 : 0;
    const span = (s: string, px: number) => ctx.measureText(s.replace(EMOJI, "")).width + (s.match(EMOJI)?.length ?? 0) * px * 1.2;
    const drawLine = (line: string, left: number, top: number, px: number) => {
        line.split(/([\uE000-\uF8FF])/).forEach((part, i) => {
            if (i % 2) {
                ctx.drawImage(content.emojis[part.charCodeAt(0) - EMOJI_BASE].image!, left + px * 0.05, top + px * 0.1, px * 1.1, px * 1.1);
                left += px * 1.2;
            } else {
                ctx.fillText(part, left, top + px * 0.15);
                left += ctx.measureText(part).width;
            }
        });
    };

    const media = shownMedia(content, style);
    const replyPad = 16;
    const replyPic = 64;
    const replyEnds = replyPad * 2 + (reply?.avatar ? replyPic + replyPad : 0) + (reply?.image ? replyPic + replyPad : 0);
    const replyCap = !style.vertical ? 118 : media.length ? 60 : 88;
    let replySize = 30;
    let replyName = "";
    let replyLines: string[] = [];
    let replyWidth = 0;
    while (reply) {
        ctx.font = fontSpec(family, replySize, true, false);
        [replyName] = clip(wrap(reply.name, inner.w - replyEnds, s => ctx.measureText(s).width), 1);
        replyWidth = ctx.measureText(replyName).width;
        ctx.font = fontSpec(family, replySize, false, false);
        replyLines = wrap(replyText, inner.w - replyEnds, s => span(s, replySize));
        if ((replyLines.length + 1) * replySize * 1.3 <= replyCap || replySize <= 22) break;
        replySize -= 2;
    }
    replyLines = clip(replyLines, Math.floor(replyCap / (replySize * 1.3)) - 1);
    replyWidth = replyEnds + Math.max(replyWidth, ...replyLines.map(s => span(s, replySize)));
    const replyTextHeight = (replyLines.length + 1) * replySize * 1.3;
    const replyHeight = reply ? Math.max(replyPic, replyTextHeight) + replyPad * 2 : 0;
    const above = reply ? replyHeight + gap : 0;
    const room = inner.h - footer - gap - header - above;

    const ratio = media.reduce((sum, m) => sum + m[0].image.width / m[0].image.height, 0);
    const textRoom = media.length ? room * 0.6 - gap : room;
    const jumbo = !text.replace(EMOJI, "").replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\p{Join_Control}\p{Variation_Selector}\s]/gu, "");

    let size = jumbo ? 160 : style.vertical ? 56 : 52;
    const measure = (s: string) => span(s, size);
    let lines: string[] = [];
    while (text) {
        ctx.font = fontSpec(family, size, style.bold, style.italic);
        lines = wrap(text, inner.w, measure);
        if (lines.length * size * 1.3 <= textRoom || size <= 18) break;
        size -= 2;
    }
    lines = clip(lines, Math.max(1, Math.floor(textRoom / (size * 1.3))));

    const textHeight = lines.length * size * 1.3;
    const mediaHeight = media.length ? Math.min(room - textHeight - (text ? gap : 0), (inner.w - gap * (media.length - 1)) / ratio) : 0;
    const body = above + header + textHeight + (text && media.length ? gap : 0) + mediaHeight;
    const top = style.place === "top" ? inner.y + footer + gap : inner.y;
    const bottom = style.place === "top" ? inner.y + inner.h : inner.y + inner.h - footer - gap;
    const start = Math.max(top, Math.min(inner.y + (inner.h - body) / 2, bottom - body));
    const centerX = area.x + area.w / 2;
    let y = start;
    ctx.textBaseline = "top";
    if (reply) {
        const middle = y + replyHeight / 2;
        const left = centerX - replyWidth / 2;
        const textX = left + replyPad + (reply.avatar ? replyPic + replyPad : 0);
        ctx.fillStyle = fg + "1f";
        ctx.beginPath();
        ctx.roundRect(left, y, replyWidth, replyHeight, 16);
        ctx.fill();
        ctx.filter = style.color ? "none" : "grayscale(1)";
        if (reply.avatar) tile(ctx, reply.avatar, left + replyPad, middle - replyPic / 2, replyPic, replyPic / 2);
        ctx.filter = "none";
        if (reply.image) tile(ctx, reply.image, left + replyWidth - replyPad - replyPic, middle - replyPic / 2, replyPic, 10);
        let ry = middle - replyTextHeight / 2;
        ctx.textAlign = "left";
        ctx.fillStyle = fg;
        ctx.font = fontSpec(family, replySize, true, false);
        ctx.fillText(replyName, textX, ry + replySize * 0.15);
        ctx.fillStyle = sub;
        ctx.font = fontSpec(family, replySize, false, false);
        for (const line of replyLines) drawLine(line, textX, ry += replySize * 1.3, replySize);
        y += above;
    }

    ctx.textAlign = "center";
    ctx.fillStyle = fg;
    if (banner) {
        ctx.shadowColor = bg + "99";
        ctx.shadowBlur = 16;
    }

    if (style.vertical) {
        ctx.font = fontSpec(family, marksSize, true, true);
        ctx.fillText("“ ”", centerX, y);
        y += header;
    }

    ctx.font = fontSpec(family, size, style.bold, style.italic);
    ctx.textAlign = "left";
    for (const line of lines) {
        drawLine(line, centerX - measure(line) / 2, y, size);
        y += size * 1.3;
    }
    ctx.textAlign = "center";

    if (text && media.length) y += gap;
    const mediaY = y;
    let mediaX = centerX - (mediaHeight * ratio + gap * (media.length - 1)) / 2;
    const placed = media.map(m => {
        const spot = { m, x: mediaX, w: mediaHeight * m[0].image.width / m[0].image.height };
        mediaX += spot.w + gap;
        return spot;
    });

    let fy = style.place === "top" ? inner.y : style.place === "bottom" ? inner.y + inner.h - footer : start + body + gap;
    if (rule && style.place !== "top") {
        ctx.fillRect(centerX - width * 0.22, fy, width * 0.44, 2);
        fy += rule;
    }
    if (rule && style.place === "top") ctx.fillRect(centerX - width * 0.22, inner.y + footer - 2, width * 0.44, 2);

    ctx.font = fontSpec(family, nameSize, false, true);
    ctx.fillText("- " + content.name, centerX, fy);
    fy += nameSize * 1.4;
    ctx.fillStyle = sub;
    ctx.font = fontSpec(family, userSize, false, false);
    ctx.fillText("@" + content.username, centerX, fy);
    fy += userSize * 1.4;
    if (style.credit) ctx.fillText(credit, centerX, fy);

    const shadow = banner ? 16 : 0;
    const drawMedia = (target: CanvasRenderingContext2D, time: number) => {
        target.shadowColor = bg + "99";
        target.shadowBlur = shadow;
        for (const p of placed) target.drawImage(frameAt(p.m, time), p.x, mediaY, p.w, mediaHeight);
    };
    let box: { x: number; y: number; w: number; h: number; } | undefined;
    if (placed.length) {
        const pad = shadow * 2 + 2;
        const last = placed.at(-1)!;
        const x = Math.max(0, Math.floor(placed[0].x - pad));
        const boxY = Math.max(0, Math.floor(mediaY - pad));
        const w = Math.min(width, Math.ceil(last.x + last.w + pad)) - x;
        const h = Math.min(height, Math.ceil(mediaY + mediaHeight + pad)) - boxY;
        if (w > 0 && h > 0) box = { x, y: boxY, w, h };
    }
    const base = keepBase && box ? ctx.getImageData(box.x, box.y, box.w, box.h) : undefined;
    drawMedia(ctx, 0);
    return { canvas, box, base, drawMedia };
}
