# /// script
# requires-python = ">=3.10"
# dependencies = ["fonttools==4.60.1", "brotli==1.1.0"]
# ///
"""Makes the fonts that the web app downloads, in assets/fonts, from those of its packages.

    uv run scripts/make-web-fonts.py

Run it from apps/recipes after changing src/components/icon-names.ts or updating the packages. uv
(https://docs.astral.sh/uv/) downloads fonttools to its own cache: the app and its build need
neither. What it makes is committed.

- Text: DM Sans whole, only in a smaller format.
- Icons: only those of icon-names.ts. "Font Awesome" is a reserved name in the licence of that font
  (SIL OFL 1.1), so a changed copy must have another one.
"""

import json
import re
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont

APP = Path(__file__).resolve().parent.parent
MODULES = APP.parent.parent / "node_modules"
OUTPUT = APP / "assets" / "fonts"
DM_SANS = MODULES / "@expo-google-fonts" / "dm-sans"
VECTOR_ICONS = (
    MODULES / "@expo" / "vector-icons" / "build" / "vendor" / "react-native-vector-icons"
)

ICONS_COPYRIGHT = (
    'Copyright (c) 2024 Fonticons, Inc. (https://fontawesome.com) with Reserved Font Name: "Font '
    'Awesome". Changed for Recetas: it has only some of the icons, and another name.'
)
ICONS_LICENCE = "This Font Software is licensed under the SIL Open Font License, Version 1.1."
LICENCE_URL = "https://scripts.sil.org/OFL"


def save(font: TTFont, name: str) -> None:
    font.flavor = "woff2"
    path = OUTPUT / f"{name}.woff2"
    font.save(path)
    print(f"{path.name}: {path.stat().st_size} bytes")


def icon_names(constant: str) -> list[str]:
    text = (APP / "src/components/icon-names.ts").read_text()
    names = re.search(rf"{constant} = \[(.*?)\]", text, re.S)
    if names is None:
        raise SystemExit(f"{constant} is not in icon-names.ts")
    return re.findall(r"'([a-z0-9-]+)'", names[1])


def make_icons(source: str, style: str, codes: list[int]) -> None:
    font = TTFont(VECTOR_ICONS / "Fonts" / source, recalcTimestamp=False)
    options = Options()
    options.notdef_outline = True
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=codes)
    subsetter.subset(font)
    missing = set(codes) - set(font.getBestCmap())
    if missing:
        raise SystemExit(f"{source} has no {', '.join(map(hex, missing))}")
    names = font["name"]
    names.names = []
    for name_id, text in {
        0: ICONS_COPYRIGHT,
        1: f"Recetas Icons {style}",
        2: "Regular",
        3: f"Recetas Icons {style}",
        4: f"Recetas Icons {style}",
        5: "Version 1.000",
        6: f"RecetasIcons-{style}",
        13: ICONS_LICENCE,
        14: LICENCE_URL,
    }.items():
        names.setName(text, name_id, 3, 1, 0x409)
    save(font, f"recetas-icons-{style.lower()}")


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for folder, weight in {
        "400Regular": "regular",
        "500Medium": "medium",
        "700Bold": "bold",
    }.items():
        source = DM_SANS / folder / f"DMSans_{folder}.ttf"
        save(TTFont(source, recalcTimestamp=False), f"dm-sans-{weight}")
    # Both have the same licence, each with its own first line.
    licence = (DM_SANS / "LICENSE_FONT").read_text()
    (OUTPUT / "LICENSE-DM-Sans.txt").write_text(licence)
    _, rest = licence.split("\n", 1)
    (OUTPUT / "LICENSE-Recetas-Icons.txt").write_text(f"{ICONS_COPYRIGHT}\n{rest}")

    outlinable = icon_names("OUTLINABLE_ICONS")
    all_codes = json.loads((VECTOR_ICONS / "glyphmaps/FontAwesome6Free.json").read_text())
    codes = {name: all_codes[name] for name in sorted([*icon_names("SOLID_ICONS"), *outlinable])}
    make_icons("FontAwesome6_Solid.ttf", "Solid", list(codes.values()))
    make_icons("FontAwesome6_Regular.ttf", "Outline", [codes[name] for name in outlinable])
    text = json.dumps(codes, indent=2)
    (APP / "src/components/icon-codes.json").write_text(f"{text}\n")


main()
