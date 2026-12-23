"""Which key each finger strikes and when, and what is on the screen. Shared by animate.py and textures.py."""
import functools
import math
import os
import re

FPS, LENGTH = 24, 288                       # frames in the loop
FINGERS = ('index', 'middle', 'ring', 'pinky')
# Bursts of typing in frames, with a short pause to read after each one.
BURSTS = ((6, 64), (76, 122), (132, 190), (202, 248))
# Then he selects what he wrote and deletes it, which brings the loop back to where it began.
SELECT, DELETE = 262, 272
KEPT, WRITTEN = 14, 20                      # rows of code already there, and rows he adds, counted from def camera()
# Touch typing: the keys each finger looks after.
TOUCH = {('l', 'pinky'): 'QAZ1', ('l', 'ring'): 'WSX2', ('l', 'middle'): 'EDC3', ('l', 'index'): 'RFVTGB45',
         ('r', 'index'): 'YHNUJM67', ('r', 'middle'): 'IK,8', ('r', 'ring'): 'OL.9', ('r', 'pinky'): "P;/0'-["}
HOME = {('l', 'pinky'): 'A', ('l', 'ring'): 'S', ('l', 'middle'): 'D', ('l', 'index'): 'F',
        ('r', 'index'): 'J', ('r', 'middle'): 'K', ('r', 'ring'): 'L', ('r', 'pinky'): ';'}
BOARD = ("1234567890-", 'QWERTYUIOP[', "ASDFGHJKL;'", 'ZXCVBNM,./')
GAPS = (3, 4, 3, 5, 3, 3, 4, 4, 3, 5, 4)    # frames from one keystroke to the next, over and over


@functools.lru_cache(None)
def rows():
    """The lines he writes: this render's own scene.py."""
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'scene.py')) as src:
        lines = src.read().splitlines()
    first = lines.index('def camera():') + KEPT
    return lines[first:first + WRITTEN]


def striker(char):
    """(side, finger, key) for a character of the code."""
    if char == ' ':
        return 'r', 'thumb', 'space'
    if char == '\n':
        return 'r', 'pinky', 'return'
    char = {'_': '-', '(': '9', ')': '0'}.get(char, char.upper())
    return next(((*who, char) for who, keys in TOUCH.items() if char in keys), None)


def shift(side, finger, key):
    """How far the hand has to move from the home row for a finger to strike a key, in keys (right, up)."""
    if finger == 'thumb':
        return 0, 0

    def place(k):
        if k == 'return':
            return 12.4, -2
        row = next(n for n, keys in enumerate(BOARD) if k in keys)
        return BOARD[row].index(k) + (0, 0.5, 0.75, 1.25)[row], -row
    (x, y), (hx, hy) = place(key), place(HOME[side, finger])
    return x - hx, y - hy


@functools.lru_cache(None)
def keystrokes():
    """(frame, side, finger, key) for each keystroke.

    He writes faster than anyone types, so each keystroke stands for a few characters: it is the next one, near where
    the code has got to, that a free finger can reach in time.
    """
    text = re.sub(r'\n+', '\n', '\n'.join(row.strip() for row in rows()))
    hits, last, n = [], {}, 0
    hand = {'l': (-99, (0, 0)), 'r': (-99, (0, 0))}     # when each hand last struck, and where it was
    for start, end in BURSTS:
        frame = start
        while frame < end:
            at = int(progress(frame) * (len(text) - 20))
            for char in text[at:at + 20]:
                who = striker(char)
                # A finger needs time to get to its next key, and he does not hit the same key twice running.
                if not who or frame - last.get(who[:2], -99) < 7 or (hits and hits[-1][3] == who[2]):
                    continue
                then, was = hand[who[0]]
                now = shift(*who)
                if math.dist(was, now) <= 0.3 * (frame - then):     # nor can a hand jump across the keyboard
                    hand[who[0]] = frame, now
                    hits.append((frame, *who))
                    last[who[:2]] = frame
                    break
            frame += GAPS[n % len(GAPS)]
            n += 1
    return [*hits, (DELETE, 'r', 'pinky', 'delete')]


def progress(frame):
    """How much of the new code is written by a frame, from 0 to 1."""
    return sum(min(max(frame - a, 0), b - a) for a, b in BURSTS) / sum(b - a for a, b in BURSTS)


@functools.lru_cache(None)
def pieces():
    """The new code split into the bits that appear one at a time: a word or symbol, with new lines indented for free."""
    out = []
    for n, row in enumerate(rows()):
        words = re.findall(r"\s*(?:\w+|'[^']*'|[^\w\s])", row) or ['']
        words[0] = ('\n' if n else '') + words[0]
        out += words
    return out


def screen_at(frame):
    """Which screen image shows at a frame: how many pieces are written, or 'selected' before the delete."""
    if frame >= DELETE:
        return 0
    if frame >= SELECT:
        return 'selected'
    return round(len(pieces()) * progress(frame))
