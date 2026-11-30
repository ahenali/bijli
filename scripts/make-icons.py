"""Rebuild the monochrome Bijli launcher/favicon art from the brand bolt.

The bolt is cropped from the supplied symbol, centred and thickened so it
stays legible at 48dp. Outputs:

  assets/icon-only.png        full square icon (black + white bolt)
  assets/icon-foreground.png  adaptive-icon foreground (transparent + bolt)
  assets/icon-background.png  adaptive-icon background (solid black)
  public/favicon.png          browser favicon

Run: python scripts/make-icons.py
"""

from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "assets" / "icon-foreground.png"
SIZE = 1024
BOLT_HEIGHT = 580  # 57% of the canvas: large, but inside the adaptive safe zone
THICKEN = 5  # odd pixel radius for the alpha dilation


def main() -> None:
    src = Image.open(SOURCE).convert("RGBA")
    alpha = src.getchannel("A")
    box = alpha.getbbox()
    if box is None:
        raise SystemExit("source bolt has no visible pixels")

    bolt = alpha.crop(box)
    width = round(bolt.width * BOLT_HEIGHT / bolt.height)
    bolt = bolt.resize((width, BOLT_HEIGHT), Image.Resampling.LANCZOS)
    bolt = bolt.filter(ImageFilter.MaxFilter(THICKEN))

    foreground = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    foreground.paste(
        Image.new("RGBA", (width, BOLT_HEIGHT), (255, 255, 255, 255)),
        ((SIZE - width) // 2, (SIZE - BOLT_HEIGHT) // 2),
        bolt,
    )
    foreground.save(ROOT / "assets" / "icon-foreground.png", optimize=True)

    background = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 255))
    background.save(ROOT / "assets" / "icon-background.png", optimize=True)

    icon = Image.alpha_composite(background, foreground)
    icon.save(ROOT / "assets" / "icon-only.png", optimize=True)
    icon.resize((268, 268), Image.Resampling.LANCZOS).save(
        ROOT / "public" / "favicon.png", optimize=True
    )

    print(f"bolt {box[2] - box[0]}x{box[3] - box[1]} -> {width}x{BOLT_HEIGHT}, centred")


if __name__ == "__main__":
    main()
