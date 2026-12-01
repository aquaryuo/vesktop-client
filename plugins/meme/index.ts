import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, sendBotMessage } from "@api/Commands";
import { fetchUserProfile } from "@utils/discord";
import definePlugin from "@utils/types";
import { DraftType, IconUtils, UploadHandler, UserStore, UserUtils } from "@webpack/common";
import { GIFEncoder } from "gifenc";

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

const EFFECTS: { name: string; label: string; frames: Frame[]; }[] = [
    { name: "fadein", label: "Fade in", frames: [still(0, 800), ...fade(true), still(1, 4000)] },
    { name: "fadeout", label: "Fade out", frames: [still(1, 4000), ...fade(false), still(0, 800)] },
    { name: "fadeinout", label: "Fade in and out", frames: [still(0, 800), ...fade(true), still(1, 4000), ...fade(false)] },
    { name: "zoom", label: "Slow zoom", frames: zoom },
    { name: "none", label: "None", frames: [still(1, 0)] }
];

interface Texts {
    top: string;
    bottom: string;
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

function caption(ctx: CanvasRenderingContext2D, text: string, top: boolean) {
    let size = 52;
    let rows: string[];
    do {
        size -= 2;
        ctx.font = `bold ${size}px ${FONT}`;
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

function draw(ctx: CanvasRenderingContext2D, image: ImageBitmap, { top, bottom }: Texts, frame: Frame) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, SIZE, SIZE);
    const scale = Math.max(SIZE / image.width, SIZE / image.height) * frame.zoom;
    const w = image.width * scale;
    const h = image.height * scale;
    ctx.filter = "grayscale(1)";
    ctx.drawImage(image, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    ctx.filter = "none";
    if (top) caption(ctx, top, true);
    if (bottom) caption(ctx, bottom, false);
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

async function makeMeme(image: ImageBitmap, texts: Texts, frames: Frame[]) {
    const ctx = Object.assign(document.createElement("canvas"), { width: SIZE, height: SIZE }).getContext("2d", { willReadFrequently: true })!;
    const gif = GIFEncoder();
    for (const [i, frame] of frames.entries()) {
        await scheduler.yield();
        const data = draw(ctx, image, texts, frame);
        const index = new Uint8Array(SIZE * SIZE);
        for (let p = 0; p < index.length; p++) index[p] = data[p * 4 + 1];
        gif.writeFrame(index, SIZE, SIZE, { palette: i ? undefined : GRAYS, delay: frame.delay });
    }
    gif.finish();
    return new File([gif.bytesView() as Uint8Array<ArrayBuffer>], "meme.gif", { type: "image/gif" });
}

async function pictureURL(userId: string, banner: boolean, guildId?: string) {
    const user = UserStore.getUser(userId) ?? await UserUtils.getUser(userId);
    if (!banner) return user.getAvatarURL(guildId, 512);
    const profile = await fetchUserProfile(userId);
    return profile?.banner && IconUtils.getUserBannerURL({ id: userId, banner: profile.banner, canAnimate: false, size: 1024 });
}

async function loadPicture(url: string) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Picture request failed with ${res.status}`);
    return createImageBitmap(await res.blob());
}

export default definePlugin({
    name: "Meme",
    description: "Use /meme to turn someone's avatar or banner into a black and white \"born to say, forced to say\" GIF that fades or zooms. It opens in the upload box, so you can check it before sending",
    authors: [{ name: "aquaryuo", id: 975151124824879125n }],

    commands: [
        {
            name: "meme",
            description: "Make a \"born to say, forced to say\" GIF from someone's avatar or banner",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [
                { name: "user", description: "Whose picture to use. Leave it empty for yours", type: ApplicationCommandOptionType.USER },
                {
                    name: "type",
                    description: "Use their avatar or their banner",
                    type: ApplicationCommandOptionType.STRING,
                    choices: [{ name: "avatar", label: "Avatar", value: "avatar" }, { name: "banner", label: "Banner", value: "banner" }]
                },
                {
                    name: "effect",
                    description: "How it moves. Fade in by default",
                    type: ApplicationCommandOptionType.STRING,
                    choices: EFFECTS.map(e => ({ name: e.name, label: e.label, value: e.name }))
                },
                { name: "top", description: "Text at the top, like born to say", type: ApplicationCommandOptionType.STRING },
                { name: "bottom", description: "Text at the bottom, like forced to say", type: ApplicationCommandOptionType.STRING }
            ],
            execute: async (args, { channel, guild }) => {
                const say = (content: string) => sendBotMessage(channel.id, { content });
                const banner = findOption<string>(args, "type", "avatar") === "banner";
                const effect = EFFECTS.find(e => e.name === findOption(args, "effect", "fadein")) ?? EFFECTS[0];
                const texts = { top: findOption(args, "top", "").trim(), bottom: findOption(args, "bottom", "").trim() };
                let picture: ImageBitmap;
                try {
                    const url = await pictureURL(findOption(args, "user", UserStore.getCurrentUser().id), banner, guild?.id);
                    if (!url) return say("They have no banner. Use type avatar instead.");
                    picture = await loadPicture(url);
                } catch {
                    return say(`Couldn't load their ${banner ? "banner" : "avatar"}.`);
                }
                const file = await makeMeme(picture, texts, effect.frames);
                setTimeout(() => UploadHandler.promptToUpload([file], channel, DraftType.ChannelMessage), 10);
            }
        }
    ]
});
