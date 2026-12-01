import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, generateId, sendBotMessage } from "@api/Commands";
import ErrorBoundary from "@components/ErrorBoundary";
import { fetchUserProfile } from "@utils/discord";
import definePlugin from "@utils/types";
import { saveFile } from "@utils/web";
import { ChannelStore, DraftType, FluxDispatcher, IconUtils, React, showToast, UploadHandler, UserStore, UserUtils, useEffect, useRef, useState } from "@webpack/common";
import { applyPalette, GIFEncoder, quantize } from "gifenc";

import { FONTS, loadFont } from "../quote/draw";
import managedStyle from "./styles.css?managed";

const SIZE = 512;
const MARGIN = 20;
const FONT = "Arial, 'Liberation Sans', Helvetica, sans-serif";
const FOOTER = ".gg/ryuo";
const GRAYS = Array.from({ length: 256 }, (_, i) => [i, i, i]);

interface Frame {
    light: number;
    zoom: number;
    delay: number;
}

const still = (light: number, delay: number): Frame => ({ light, zoom: 1, delay });
const fade = (up: boolean) => [1, 2, 3, 4, 5].map(k => still((up ? k : 6 - k) / 6, 100));
const zoom = Array.from({ length: 40 }, (_, i): Frame => ({ light: 1, zoom: 1 + 0.15 * Math.sin(i / 39 * Math.PI / 2), delay: i === 39 ? 1500 : 100 }));

const EFFECTS: { value: string; label: string; frames: Frame[]; }[] = [
    { value: "fadein", label: "Fade in", frames: [still(0, 800), ...fade(true), still(1, 4000)] },
    { value: "fadeout", label: "Fade out", frames: [still(1, 4000), ...fade(false), still(0, 800)] },
    { value: "fadeinout", label: "Fade in and out", frames: [still(0, 800), ...fade(true), still(1, 4000), ...fade(false)] },
    { value: "zoom", label: "Slow zoom", frames: zoom },
    { value: "none", label: "None", frames: [still(1, 0)] }
];

const FONT_ITEMS = [{ value: "arial", label: "Arial" }, ...FONTS.map(f => ({ value: f.alias, label: f.family }))];

const TOGGLES: ["color" | "bold" | "italic", string, string | { d: string; }][] = [
    ["color", "Colour", { d: "M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2zM13.5 6.5h.01M17.5 10.5h.01M8.5 7.5h.01M6.5 12.5h.01" }],
    ["bold", "Bold", "B"],
    ["italic", "Italic", "I"]
];

interface Style {
    top: string;
    bottom: string;
    effect: string;
    picture: string;
    font: string;
    color: boolean;
    bold: boolean;
    italic: boolean;
}

function styleFont(style: Style) {
    const font = FONTS.find(f => f.alias === style.font);
    return font && loadFont(font, style.top + style.bottom).catch(() => undefined);
}

function fontSpec(style: Style, size: number) {
    const family = FONTS.find(f => f.alias === style.font)?.family;
    return `${style.italic ? "italic " : ""}${style.bold ? "bold" : "normal"} ${size}px ${family ? `"${family}", ` : ""}${FONT}`;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number) {
    const rows: string[] = [];
    for (const word of text.split(/\s+/).filter(Boolean)) {
        const row = rows.length ? `${rows.at(-1)} ${word}` : word;
        if (rows.length && ctx.measureText(row).width <= max) rows[rows.length - 1] = row;
        else rows.push(word);
    }
    return rows;
}

function caption(ctx: CanvasRenderingContext2D, text: string, top: boolean, style: Style) {
    let size = 52;
    let rows: string[];
    do {
        size -= 2;
        ctx.font = fontSpec(style, size);
        rows = wrap(ctx, text, SIZE * 0.7);
    } while (size > 20 && (rows.length > 3 || rows.some(r => ctx.measureText(r).width > SIZE - MARGIN * 2)));
    const line = size * 1.05;
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.lineWidth = size / 5;
    ctx.strokeStyle = "#000";
    ctx.fillStyle = "#fff";
    rows.forEach((row, i) => {
        const y = top ? MARGIN + size * 0.75 + i * line : SIZE - MARGIN - (rows.length - 1 - i) * line;
        ctx.strokeText(row, SIZE / 2, y);
        ctx.fillText(row, SIZE / 2, y);
    });
}

function draw(ctx: CanvasRenderingContext2D, image: ImageBitmap, style: Style, frame: Frame) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, SIZE, SIZE);
    const scale = Math.max(SIZE / image.width, SIZE / image.height) * frame.zoom;
    const w = image.width * scale;
    const h = image.height * scale;
    ctx.filter = style.color ? "none" : "grayscale(1)";
    ctx.drawImage(image, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    ctx.filter = "none";
    if (style.top) caption(ctx, style.top, true, style);
    if (style.bottom) caption(ctx, style.bottom, false, style);
    ctx.font = `bold 20px ${FONT}`;
    ctx.textAlign = "right";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.5)";
    ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
    ctx.strokeText(FOOTER, SIZE - 8, SIZE - 8);
    ctx.fillText(FOOTER, SIZE - 8, SIZE - 8);
    if (frame.light < 1) {
        ctx.fillStyle = `rgba(0, 0, 0, ${1 - frame.light})`;
        ctx.fillRect(0, 0, SIZE, SIZE);
    }
    return ctx.getImageData(0, 0, SIZE, SIZE).data;
}

async function makeMeme(image: ImageBitmap, style: Style, frames: Frame[], signal?: AbortSignal) {
    await styleFont(style);
    const ctx = Object.assign(document.createElement("canvas"), { width: SIZE, height: SIZE }).getContext("2d", { willReadFrequently: true })!;
    const gif = GIFEncoder();
    for (const [i, frame] of frames.entries()) {
        await scheduler.yield();
        signal?.throwIfAborted();
        const data = draw(ctx, image, style, frame);
        if (style.color) {
            const palette = quantize(data, 256, { format: "rgb444" });
            gif.writeFrame(applyPalette(data, palette), SIZE, SIZE, { palette, delay: frame.delay });
            continue;
        }
        const index = new Uint8Array(SIZE * SIZE);
        for (let p = 0; p < index.length; p++) index[p] = data[p * 4 + 1];
        gif.writeFrame(index, SIZE, SIZE, { palette: i ? undefined : GRAYS, delay: frame.delay });
    }
    gif.finish();
    return new File([gif.bytesView() as Uint8Array<ArrayBuffer>], "meme.gif", { type: "image/gif" });
}

async function poster(image: ImageBitmap, style: Style) {
    await styleFont(style);
    const canvas = Object.assign(document.createElement("canvas"), { width: SIZE, height: SIZE });
    draw(canvas.getContext("2d", { willReadFrequently: true })!, image, style, still(1, 0));
    return new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("Meme render failed")), "image/png"));
}

interface Meme {
    avatar: ImageBitmap;
    banner?: ImageBitmap;
    style: Style;
}

const memes = new Map<string, Meme>();

const PICTURES = [{ value: "avatar", label: "Avatar" }, { value: "banner", label: "Banner" }];

const HELSEA_ID = "1519828760436936704";

async function helseaAuthor() {
    const user = UserStore.getUser(HELSEA_ID) ?? await UserUtils.getUser(HELSEA_ID).catch(() => null);
    if (!user) return;
    return { id: user.id, username: user.username, globalName: user.globalName, discriminator: user.discriminator, avatar: user.avatar, bot: true };
}

function Picker({ label, value, items, onChange }: { label: string; value: string; items: { value: string; label: string; }[]; onChange: (value: string) => void; }) {
    return (
        <select className="vc-meme-select" aria-label={label} value={value} onChange={e => onChange(e.currentTarget.value)}>
            <button type="button">{React.createElement("selectedcontent")}</button>
            {items.map(i => <option key={i.value} value={i.value}>{i.label}</option>)}
        </select>
    );
}

function MemeCard({ meme, channelId }: { meme: Meme; channelId: string; }) {
    const [style, setStyle] = useState(meme.style);
    const [url, setUrl] = useState<string>();
    const [busy, setBusy] = useState(true);
    const gif = useRef<Promise<File> | undefined>(undefined);
    const last = useRef(style);
    const picture = (style.picture === "banner" && meme.banner) || meme.avatar;
    const set = (change: Partial<Style>) => setStyle({ ...style, ...change });

    useEffect(() => {
        const typed = style.top !== last.current.top || style.bottom !== last.current.bottom;
        meme.style = last.current = style;
        const abort = new AbortController();
        let made: string | undefined;
        setBusy(true);
        const { frames } = EFFECTS.find(e => e.value === style.effect) ?? EFFECTS[0];
        gif.current = new Promise(r => setTimeout(r, typed ? 400 : 0)).then(() => makeMeme(picture, style, frames, abort.signal));
        gif.current.then(file => {
            if (abort.signal.aborted) return;
            made = URL.createObjectURL(file);
            setUrl(made);
        }, () => {
            if (!abort.signal.aborted) showToast({ text: "Couldn't make the meme", variant: "critical" });
        }).finally(() => {
            if (!abort.signal.aborted) setBusy(false);
        });
        return () => {
            abort.abort();
            if (made) URL.revokeObjectURL(made);
        };
    }, [style]);

    const withGif = (action: (file: File) => void, failed: string) => {
        gif.current?.then(action).catch(() => showToast({ text: failed, variant: "critical" }));
    };

    const send = () => withGif(file => {
        const channel = ChannelStore.getChannel(channelId);
        if (channel) UploadHandler.promptToUpload([file], channel, DraftType.ChannelMessage);
    }, "Couldn't send the meme");

    const save = () => withGif(saveFile, "Couldn't save the meme");

    const copy = () => {
        navigator.clipboard.write([new ClipboardItem({ "image/png": poster(picture, style) })])
            .then(() => showToast({ text: "Meme copied as PNG. The clipboard can't hold a GIF, so use Send or Save for one", variant: "success" }))
            .catch(() => showToast({ text: "Couldn't copy the meme", variant: "critical" }));
    };

    return (
        <div className="vc-meme">
            {url ? <img className="vc-meme-image" src={url} alt={[style.top, style.bottom].filter(Boolean).join(", ") || "Meme"} /> : <div className="vc-meme-image" />}
            {busy && <span className="vc-meme-busy" role="status">Making the GIF…</span>}
            <input className="vc-meme-input" aria-label="Top text" placeholder="Top text, like born to say" value={style.top} onChange={e => set({ top: e.currentTarget.value })} />
            <input className="vc-meme-input" aria-label="Bottom text" placeholder="Bottom text, like forced to say" value={style.bottom} onChange={e => set({ bottom: e.currentTarget.value })} />
            <div className="vc-meme-toggles">
                {TOGGLES.map(([key, title, label]) => (
                    <button key={key} type="button" title={title} aria-label={title} aria-pressed={style[key]} className="vc-meme-toggle" onClick={() => set({ [key]: !style[key] })}>
                        {typeof label === "string" ? label : <svg viewBox="0 0 24 24" aria-hidden="true"><path d={label.d} /></svg>}
                    </button>
                ))}
            </div>
            <div className="vc-meme-actions">
                <Picker label="Effect" value={style.effect} items={EFFECTS} onChange={effect => set({ effect })} />
                <Picker label="Font" value={style.font} items={FONT_ITEMS} onChange={font => set({ font })} />
                {meme.banner && <Picker label="Picture" value={style.picture} items={PICTURES} onChange={picture => set({ picture })} />}
                <div className="vc-meme-buttons">
                    <button type="button" className="vc-meme-button vc-meme-primary" onClick={send}>Send</button>
                    <button type="button" className="vc-meme-button" onClick={save}>Save</button>
                    <button type="button" className="vc-meme-button" onClick={copy}>Copy</button>
                </div>
            </div>
        </div>
    );
}

async function loadPicture(url: string) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Picture request failed with ${res.status}`);
    return createImageBitmap(await res.blob());
}

async function loadPictures(userId: string, guildId?: string) {
    const user = UserStore.getUser(userId) ?? await UserUtils.getUser(userId);
    const profile = await fetchUserProfile(userId).catch(() => { FluxDispatcher.dispatch({ type: "USER_PROFILE_FETCH_FAILURE", userId }); });
    const banner = profile?.banner && IconUtils.getUserBannerURL({ id: userId, banner: profile.banner, canAnimate: false, size: 1024 });
    return Promise.all([
        loadPicture(user.getAvatarURL(guildId, 512)),
        banner ? loadPicture(banner).catch(() => undefined) : undefined
    ]);
}

export default definePlugin({
    name: "Meme",
    description: "Use /meme to make a \"born to say, forced to say\" GIF from someone's avatar or banner. Only you see it, and you set the text, picture, font, colour and effect there before you send it.",
    authors: [{ name: "aquaryuo", id: 975151124824879125n }],
    managedStyle,

    stop() {
        memes.clear();
    },

    renderMessageAccessory: ({ message }) => {
        const meme = memes.get(message.id);
        if (!meme) return null;
        return (
            <ErrorBoundary noop>
                <MemeCard meme={meme} channelId={message.channel_id} />
            </ErrorBoundary>
        );
    },

    commands: [
        {
            name: "meme",
            description: "Make a \"born to say, forced to say\" GIF from someone's avatar or banner. Only you see it",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [
                { name: "user", description: "Whose picture to use. Leave it empty for yours", type: ApplicationCommandOptionType.USER }
            ],
            execute: async (args, { channel, guild }) => {
                const helsea = await helseaAuthor();
                try {
                    const [avatar, banner] = await loadPictures(findOption(args, "user", UserStore.getCurrentUser().id), guild?.id);
                    const id = generateId();
                    memes.set(id, { avatar, banner, style: { top: "", bottom: "", effect: "fadein", picture: "avatar", font: "arial", color: false, bold: true, italic: false } });
                    sendBotMessage(channel.id, { id, author: helsea, content: "" });
                } catch {
                    sendBotMessage(channel.id, { author: helsea, content: "Couldn't load their avatar." });
                }
            }
        }
    ]
});
