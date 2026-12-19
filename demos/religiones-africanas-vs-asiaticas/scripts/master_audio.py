"""
master_audio.py — Diseño sonoro cinematográfico + mezcla de voz + SFX táctiles + normalización -14 LUFS.
Usa únicamente numpy, wave y ffmpeg (sin scipy).
"""
import json
import os
import subprocess
import wave
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AUDIO_DIR = os.path.join(ROOT, "audio")
OUT_DIR = os.path.join(ROOT, "out")
SFX_DIR = os.path.join(OUT_DIR, "sfx")
SR = 48000


def get_ffmpeg():
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return "ffmpeg"


def moving_avg(sig, window):
    w = max(1, int(window))
    kernel = np.ones(w, dtype=np.float32) / w
    return np.convolve(sig, kernel, mode="same")


def save_wav(path, sig):
    pcm = np.clip(sig * 32767.0, -32768, 32767).astype(np.int16)
    with wave.open(path, "w") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())


def read_wav_mono(path):
    with wave.open(path, "r") as wf:
        raw = wf.readframes(wf.getnframes())
        arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    return arr


def mp3_to_wav_array(ffmpeg, mp3_path, tmp_wav):
    subprocess.run(
        [ffmpeg, "-y", "-i", mp3_path, "-ac", "1", "-ar", str(SR), "-sample_fmt", "s16", tmp_wav],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=True,
    )
    return read_wav_mono(tmp_wav)


def gen_whoosh(rng, dur=0.52):
    """Smooth bandpass-feeling air whoosh for whip-pan transitions."""
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    noise = rng.normal(0, 1, n).astype(np.float32)
    # Two-stage difference & smoothing to sculpt mid-air sweep
    low = moving_avg(noise, 180)
    mid = moving_avg(noise, 24) - low
    env = (np.sin(np.pi * t / dur) ** 2.2).astype(np.float32)
    sweep_tone = 0.22 * np.sin(2 * np.pi * (110 + 260 * np.sin(np.pi * t / dur)) * t)
    sig = (mid * 1.15 + sweep_tone) * env * 0.62
    return sig.astype(np.float32)


def gen_sub_hit(dur=1.15):
    """Deep cinematic sub-bass impact (110Hz -> 38Hz)."""
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    freq = 110.0 * np.exp(-t * 5.2) + 38.0
    phase = 2 * np.pi * np.cumsum(freq) / SR
    env = np.exp(-t * 3.4)
    attack = int(SR * 0.008)
    env[:attack] *= np.linspace(0, 1, attack)
    punch = 0.28 * np.sin(2 * np.pi * 190 * t) * np.exp(-t * 28.0)
    sig = (np.sin(phase) * env + punch) * 0.72
    return sig.astype(np.float32)


def gen_ui_tick(dur=0.045):
    """Ultra-short refined tactile UI click for Dim-to-Lit reveals."""
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    env = np.exp(-t * 95.0)
    attack = int(SR * 0.002)
    env[:attack] *= np.linspace(0, 1, attack)
    sig = (np.sin(2 * np.pi * 1180 * t) * 0.6 + np.sin(2 * np.pi * 2360 * t) * 0.28) * env * 0.42
    return sig.astype(np.float32)


def gen_ambient_bed(dur):
    """Warm dark documentary ambient pad in Dm9 -> Cmaj7 -> Bbmaj7 -> Am9."""
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False, dtype=np.float64)
    chords = [
        [73.42, 110.00, 164.81, 220.00],  # Dm9 feel
        [65.41, 130.81, 196.00, 246.94],  # Cmaj7
        [58.27, 116.54, 174.61, 220.00],  # Bbmaj7
        [55.00, 110.00, 164.81, 196.00],  # Am7
    ]
    sig = np.zeros(n, dtype=np.float32)
    seg_len = 8.5
    segs = int(np.ceil(dur / seg_len))
    for i in range(segs):
        c = chords[i % len(chords)]
        i0 = int(i * seg_len * SR)
        i1 = min(n, int((i + 1) * seg_len * SR))
        if i1 <= i0:
            break
        lt = t[i0:i1] - t[i0]
        seg_dur = max(0.05, float(lt[-1]))
        env = np.sin(np.pi * np.clip(lt / seg_dur, 0, 1)) ** 0.65
        pad = np.zeros(i1 - i0, dtype=np.float32)
        for f in c:
            pad += np.sin(2 * np.pi * f * lt).astype(np.float32) * 0.16
            pad += np.sin(2 * np.pi * (f * 1.0022) * lt).astype(np.float32) * 0.07
        sig[i0:i1] += pad * env.astype(np.float32)
    # Gentle low-pass smoothing & slow breathing modulation
    sig = moving_avg(sig, 22)
    sig *= (0.86 + 0.14 * np.sin(2 * np.pi * 0.18 * t)).astype(np.float32)
    # Fade in & out
    fi = min(int(SR * 1.6), n // 4)
    fo = min(int(SR * 2.5), n // 4)
    sig[:fi] *= np.linspace(0, 1, fi, dtype=np.float32)
    sig[-fo:] *= np.linspace(1, 0, fo, dtype=np.float32)
    return sig.astype(np.float32)


def place(buf, clip, start_sec, gain=1.0):
    i0 = int(round(start_sec * SR))
    if i0 < 0 or i0 >= len(buf):
        return
    i1 = min(len(buf), i0 + len(clip))
    buf[i0:i1] += clip[: i1 - i0] * gain


def main():
    os.makedirs(SFX_DIR, exist_ok=True)
    ffmpeg = get_ffmpeg()
    with open(os.path.join(ROOT, "timeline.json"), "r", encoding="utf-8") as f:
        tl = json.load(f)

    fps = float(tl["fps"])
    total_sec = float(tl["total_sec"])
    total_samples = int(np.ceil(total_sec * SR))

    rng = np.random.default_rng(42)
    whoosh = gen_whoosh(rng)
    sub_hit = gen_sub_hit()
    ui_tick = gen_ui_tick()
    bed = gen_ambient_bed(total_sec)

    save_wav(os.path.join(SFX_DIR, "whoosh.wav"), whoosh)
    save_wav(os.path.join(SFX_DIR, "sub_hit.wav"), sub_hit)
    save_wav(os.path.join(SFX_DIR, "ui_tick.wav"), ui_tick)

    mix_voice = np.zeros(total_samples, dtype=np.float32)
    mix_sfx = np.zeros(total_samples, dtype=np.float32)

    tmp_wav = os.path.join(SFX_DIR, "_tmp_voice.wav")
    for idx, sc in enumerate(tl["scenes"]):
        sid = sc["id"]
        start_s = sc["start_frame"] / fps
        dur_s = sc["duration_frames"] / fps
        voice_s = start_s + float(sc["voice_delay_sec"])

        # Voice track
        mp3_path = os.path.join(AUDIO_DIR, f"{sid}.mp3")
        voice_arr = mp3_to_wav_array(ffmpeg, mp3_path, tmp_wav)
        # Normalize each voice clip peak modestly
        peak = float(np.max(np.abs(voice_arr))) if len(voice_arr) else 1.0
        if peak > 0.01:
            voice_arr = voice_arr * (0.85 / peak)
        place(mix_voice, voice_arr, voice_s, gain=1.0)

        # Whip-pan transition whoosh at scene entries (skip scene 0)
        if idx > 0:
            place(mix_sfx, whoosh, max(0.0, start_s - 0.14), gain=0.44)

        # Sub-bass hits: opening, chapter divider (scene_02), final thesis (scene_07)
        if sid == "scene_01":
            place(mix_sfx, sub_hit, 0.04, gain=0.52)
        elif sid == "scene_02":
            place(mix_sfx, sub_hit, start_s + 0.04, gain=0.55)
        elif sid == "scene_07":
            place(mix_sfx, sub_hit, start_s + 0.08, gain=0.56)

        # Tactile UI ticks on Dim-to-Lit / Bezier / Dial / Node reveals
        if sid == "scene_03":
            place(mix_sfx, ui_tick, start_s + 0.35, gain=0.50)
            place(mix_sfx, ui_tick, start_s + dur_s / 3.0, gain=0.50)
            place(mix_sfx, ui_tick, start_s + (2.0 * dur_s) / 3.0, gain=0.50)
        elif sid == "scene_04":
            for k in range(3):
                t_off = (18 + k * sc["duration_frames"] * 0.25) / fps
                place(mix_sfx, ui_tick, start_s + t_off, gain=0.48)
        elif sid == "scene_05":
            place(mix_sfx, ui_tick, start_s + 20 / fps, gain=0.46)
            place(mix_sfx, ui_tick, start_s + 75 / fps, gain=0.46)
        elif sid == "scene_06":
            for frac in (0.22, 0.48, 0.72):
                place(mix_sfx, ui_tick, start_s + dur_s * frac, gain=0.55)

    if os.path.exists(tmp_wav):
        os.remove(tmp_wav)

    # Ambient bed at ~ -21 dB relative to voice
    master = mix_voice * 1.0 + mix_sfx * 0.85 + bed * 0.19
    # Soft limiter to prevent clipping before loudnorm
    peak = float(np.max(np.abs(master)))
    if peak > 0.96:
        master = master * (0.96 / peak)

    raw_mix = os.path.join(OUT_DIR, "master_raw.wav")
    norm_mix = os.path.join(OUT_DIR, "master_audio.wav")
    save_wav(raw_mix, master)

    subprocess.run(
        [
            ffmpeg, "-y", "-i", raw_mix,
            "-af", "loudnorm=I=-14:TP=-1.5:LRA=11",
            "-ar", str(SR), "-ac", "2",
            norm_mix,
        ],
        check=True,
    )
    print(f"[OK] Master audio listo (-14 LUFS): {norm_mix}")

    silent_mp4 = os.path.join(OUT_DIR, "video_silent.mp4")
    final_mp4 = os.path.join(OUT_DIR, "religiones_africanas_vs_asiaticas_1080p.mp4")
    if os.path.exists(silent_mp4):
        subprocess.run(
            [
                ffmpeg, "-y",
                "-i", silent_mp4,
                "-i", norm_mix,
                "-c:v", "copy",
                "-c:a", "aac", "-b:a", "192k",
                "-shortest",
                "-movflags", "+faststart",
                final_mp4,
            ],
            check=True,
        )
        print(f"[OK] Video final muxed: {final_mp4}")
    else:
        print("[WARN] video_silent.mp4 aún no existe; corre primero remotion render.")


if __name__ == "__main__":
    main()
