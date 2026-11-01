#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""موسيقى خلفية هادية — باد سينوسيتي 70 ثانية (Am F C G)"""
import numpy as np, wave, os

SR = 44100
DUR = 70.0
OUT = "/tmp/nkvideo/music.wav"

# أوتانات النوتات (A=220)
NOTE = {"A2":110.0, "C3":130.81, "E3":164.81, "F2":87.31, "F3":174.61,
        "G2":98.0, "G3":196.0, "A3":220.0, "C4":261.63, "E4":329.63, "F4":349.23, "G4":392.0, "A4":440.0}

# تتابع كوردات هادي: Am → F → C → G (كل كورد 8 ثواني)
CHORDS = [
    ["A2", "E3", "A3", "C4", "E4"],
    ["F2", "C3", "F3", "A3", "C4"],
    ["C3", "G2", "C4", "E4", "G3"],
    ["G2", "D3", "G3", "B3", "D4"],
]
# D3/B3 مش في القاموس — نضيفهم
NOTE["D3"] = 146.83; NOTE["B3"] = 246.94; NOTE["D4"] = 293.66

chord_len = 8.0
n_total = int(SR * DUR)
audio = np.zeros(n_total)

t_axis = np.arange(int(SR * chord_len)) / SR

for ci in range(int(np.ceil(DUR / chord_len))):
    chord = CHORDS[ci % len(CHORDS)]
    start = int(ci * chord_len * SR)
    seg_len = min(int(SR * chord_len), n_total - start)
    if seg_len <= 0:
        break
    t = t_axis[:seg_len]
    seg = np.zeros(seg_len)
    for ni, note in enumerate(chord):
        f = NOTE[note]
        amp = 0.16 / (ni + 1.2)
        # إزاحة طفيفة في الضبط (detune) لدفء الصوت
        seg += amp * np.sin(2*np.pi*f*t + ni*0.7)
        seg += amp * 0.35 * np.sin(2*np.pi*(f*1.003)*t + ni)
    # مغلف ناعم: دخول وخروج بطيء لكل كورد
    fade = int(SR * 2.2)
    env = np.ones(seg_len)
    if seg_len > 2*fade:
        env[:fade] = np.linspace(0, 1, fade) ** 2
        env[-fade:] = np.linspace(1, 0, fade) ** 2
    else:
        env = np.linspace(0, 1, seg_len) ** 0.5
    audio[start:start+seg_len] += seg * env

# تنفس خفيف (LFO بطيء)
lfo = 0.85 + 0.15 * np.sin(2*np.pi*0.07*np.arange(n_total)/SR)
audio *= lfo

# تلاشي نهاية عام
tail = int(SR*3)
audio[-tail:] *= np.linspace(1, 0, tail)

# تطبيع ليف + ستيريو بسيط
audio = audio / np.max(np.abs(audio)) * 0.32
delay = int(SR * 0.012)
right = np.concatenate([np.zeros(delay), audio[:-delay]])
stereo = np.stack([audio, 0.92*right + 0.08*audio], axis=1)
pcm = (stereo * 32767).astype(np.int16)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with wave.open(OUT, "w") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print("music.wav:", DUR, "s")
