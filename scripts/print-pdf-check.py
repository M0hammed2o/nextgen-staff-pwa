"""Dev-only: rasterise print_*.pdf to PNG (pages stacked like a roll) and
report page count and whether the END marker text made it onto paper."""
import sys, glob, os
import fitz  # PyMuPDF
out = sys.argv[1]
for pdf in sorted(glob.glob(os.path.join(out, "print_*.pdf"))):
    d = fitz.open(pdf)
    text = "".join(p.get_text() for p in d)
    end = "END OF" in text
    pix = [p.get_pixmap(dpi=110) for p in d]
    w = max(p.width for p in pix); h = sum(p.height for p in pix) + 6 * (len(pix) - 1)
    canvas = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, w, h), 0); canvas.set_rect(canvas.irect, (200, 200, 200))
    y = 0
    for p in pix:
        p2 = fitz.Pixmap(fitz.csRGB, p) if p.n != 3 or p.alpha else p
        p2.set_origin(0, y); canvas.copy(p2, p2.irect); y += p.height + 6
    png = pdf[:-4] + ".png"; canvas.save(png)
    print(f"{os.path.basename(pdf)}: pages={len(d)} end_marker_printed={end} -> {os.path.basename(png)}")
