import { MODULE } from "./config.js";
import { TP } from "./tp.js";
import { gridSize } from "./util.js";

function toVolume(value) {
    const n = Number(value);
    const input = Number.isFinite(n) ? Math.min(Math.max(n, 0), 1) : 0.5;
    const helper = foundry.audio?.AudioHelper ?? globalThis.AudioHelper;
    return helper?.inputToVolume ? helper.inputToVolume(input) : input;
}

function toRadius(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n * (canvas.grid.distance || 1);
}

function audioHelper() {
    return foundry.audio?.AudioHelper ?? globalThis.AudioHelper;
}

export class AudioHandler {
    constructor() {
        // tokenId -> { src, sound } local looping playback for the DM (audioDM)
        this.dmSounds = new Map();
    }

    async createPatrolAudio(tokenId, file, audioLocal, radius, volume) {
        const token = canvas.tokens.get(tokenId);
        if (!token || !canvas.scene) return;
        const halfGrid = gridSize() / 2;
        const paused = this._tokenPaused(tokenId);
        try {
            const [sound] = await canvas.scene.createEmbeddedDocuments("AmbientSound", [
                {
                    x: token.x + halfGrid,
                    y: token.y + halfGrid,
                    path: file,
                    radius: toRadius(radius),
                    volume: toVolume(volume),
                    walls: !!audioLocal,
                    repeat: true,
                    paused: await paused,
                    flags: { [MODULE]: { tokenId: tokenId } },
                },
            ]);
            return sound;
        } catch (err) {
            console.log("Foundry-Patrol: Error in creating audio", err);
        }
    }

    async updateAmbientPosition(x, y, ambientSoundId) {
        const sound = canvas.sounds.get(ambientSoundId);
        if (!sound) return;
        const halfGrid = gridSize() / 2;
        await sound.document.update({ x: x + halfGrid, y: y + halfGrid });
    }

    async updateAudioInfo(ambientSoundId, file, audioLocal, radius, volume) {
        const sound = canvas.sounds.get(ambientSoundId);
        if (!sound) return;
        await sound.document.update({
            path: file,
            walls: !!audioLocal,
            radius: toRadius(radius),
            volume: toVolume(volume),
        });
    }

    hasAudio(tokenId) {
        return TP.tokenPatroller._hasAudio(tokenId);
    }

    /** True when the token's sound is paused (per-token flag or scene-wide switch). */
    async _tokenPaused(tokenId) {
        const data = TP.tokenPatroller.getTokenData(tokenId);
        return !!data?.audioPaused || (await TP.patrolDataManager.getAudioPaused());
    }

    /** Pauses/resumes the token's persistent AmbientSound document. */
    async setPaused(ambientSoundId, paused) {
        const sound = canvas.sounds.get(ambientSoundId);
        if (sound) await sound.document.update({ paused: !!paused });
    }

    /**
     * On-move mode: play the sound once for every connected client (including
     * the DM) each time the token moves, instead of a looping ambient sound.
     */
    async playMoveSound(tokenId) {
        const data = TP.tokenPatroller.getTokenData(tokenId);
        if (!data?.audioPath || data.audioOnMove != true) return;
        if (await this._tokenPaused(tokenId)) return;
        const storedVolume = Number(data.audioVolume);
        const volume = Number.isFinite(storedVolume) && storedVolume > 0 ? storedVolume : 0.5;
        try {
            audioHelper()?.play?.({ src: data.audioPath, volume: toVolume(volume), loop: false, autoplay: true }, true);
        } catch (err) {
            console.log("Foundry-Patrol: Error in playing move sound", err);
        }
    }

    /** Stops the DM's local looping playback for a token, if any. */
    stopDMHearing(tokenId) {
        const entry = this.dmSounds.get(tokenId);
        if (entry) {
            entry.sound?.stop?.();
            this.dmSounds.delete(tokenId);
        }
    }

    /**
     * Keeps a local looping playback of the token's sound on the GM client when
     * the token's audioDM option is on (follow mode). Stops it when the option
     * is off, the sound is paused, or the mode switched to on-move.
     */
    async syncDMHearing(tokenId) {
        if (!game.user.isGM) return;
        const data = TP.tokenPatroller.getTokenData(tokenId);
        const entry = this.dmSounds.get(tokenId);
        const want = !data?.audioOnMove && !!data?.audioDM && !!data?.audioPath && !(await this._tokenPaused(tokenId));
        if (want) {
            if (!entry || entry.src !== data.audioPath) {
                entry?.sound?.stop?.();
                const sound = audioHelper()?.play?.({ src: data.audioPath, volume: toVolume(data.audioVolume), loop: true, autoplay: true }, false);
                this.dmSounds.set(tokenId, { src: data.audioPath, sound });
            }
        } else if (entry) {
            this.stopDMHearing(tokenId);
        }
    }
}
