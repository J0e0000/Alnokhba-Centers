#!/usr/bin/env python3
"""Generate a subtle corporate ambient pad (72s) as background music."""
import numpy as np
import wave

SR = 44100
DUR = 72.0
t = np.arange(int(SR * DUR)) / SR

def note(f):
    return (np.sin(2*np.pi*f*t) + 0.35*np.sin(2*np.pi*2*f*t) + 0.15*np.sin(2*np.pi*3*f*t))

def env_seg(start, length, attack=3.0, release=3.5):
    e = np.zeros_like(t)
    i0, i1 = int(start*SR), min(int((start+length)*SR), len(t))
    seg = np.ones(i1-i0)
    a = int(attack*SR); r = int(release*SR)
    seg[:a] = np.linspace(0, 1, a)**2
    seg[-r:] = np.linspace(1, 0, r)**2
    e[i0:i1] = seg
    return e

# Chord progression (Hz): C major-ish warm corporate: C-G-Am-F (octave 3/4)
C3, E3, G3, C4 = 130.81, 164.81, 196.00, 261.63
G2, B2, D3, G3b = 98.00, 123.47, 146.83, 196.00
A2, C3b, E3b, A3 = 110.00, 130.81, 164.81, 220.00
F2, A2b, C3c, F3 = 87.31, 110.00, 130.81, 174.61

chords = [
    [C3, E3, G3, C4],          # C
    [G2, B2, D3, G3b],         # G
    [A2, C3b, E3b, A3],        # Am
    [F2, A2b, C3c, F3],        # F
]
seg_len = DUR / 4
audio = np.zeros_like(t)
for i, ch in enumerate(chords):
    e = env_seg(i*seg_len, seg_len + 2.0)  # overlap 2s for smooth crossfade
    ch_sum = sum(note(f) for f in ch) / len(ch)
    audio += ch_sum * e / 4

audio = audio / (np.max(np.abs(audio)) + 1e-9) * 0.85
# gentle fade in/out
fi, fo = int(2.5*SR), int(3.5*SR)
audio[:fi] *= np.linspace(0, 1, fi)**2
audio[-fo:] *= np.linspace(1, 0, fo)**2

pcm = (audio * 32767 * 0.9).astype(np.int16)
with wave.open("/home/z/my-project/scripts/showcase/video/music.wav", "w") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print("music.wav done:", DUR, "s")
