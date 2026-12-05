"""Añade cabecera corrida (marca) y número de página al PDF impreso por Chrome."""
import sys, fitz
src, dst = sys.argv[1], sys.argv[2]
DIN = '/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf'
ink, sub, blue, org, rule = (0.078, 0.094, 0.129), (0.36, 0.39, 0.44), (0.165, 0.47, 0.84), (0.92, 0.41, 0.2), (0.89, 0.9, 0.91)
doc = fitz.open(src)
if '--negro' in sys.argv:
    ink = sub = blue = org = (0, 0, 0); rule = (0, 0, 0)
n = doc.page_count
for i, pg in enumerate(doc):
    W, H = pg.rect.width, pg.rect.height
    m = 13 * 72 / 25.4
    pg.insert_font(fontname='din', fontfile=DIN)
    if i > 0:
        y = 11 * 72 / 25.4
        pg.insert_text((m, y), 'STINT', fontname='din', fontsize=11, color=ink)
        w = fitz.Font(fontfile=DIN).text_length('STINT', 11)
        pg.insert_text((m + w, y), 'PRO', fontname='din', fontsize=11, color=blue)
        w2 = fitz.Font(fontfile=DIN).text_length('STINTPRO', 11)
        pg.draw_rect(fitz.Rect(m + w2 + 1.5, y - 2.4, m + w2 + 4.1, y + .2), color=None, fill=org)
        pg.insert_text((m + w2 + 9, y - .3), 'INTELIGENCIA DE CARRERA', fontname='helv', fontsize=5.6, color=sub)
        t = sys.argv[3] if len(sys.argv) > 3 else 'Ranking de pilotos · Libres SWC · Karting Campillos · 12–13 nov 2026'
        pg.insert_text((W - m - fitz.get_text_length(t, 'helv', 6.8), y - .3), t, fontname='helv', fontsize=6.8, color=sub)
        pg.draw_line((m, y + 3.2), (W - m, y + 3.2), color=rule, width=.6)
    f = f'{i + 1} / {n}'
    pg.insert_text((W - m - fitz.get_text_length(f, 'helv', 7), H - 6 * 72 / 25.4), f, fontname='helv', fontsize=7, color=sub)
    pg.insert_text((m, H - 6 * 72 / 25.4), 'Datos: StintPro Logger · cronometraje Apex', fontname='helv', fontsize=6.5, color=sub)
doc.save(dst, garbage=3, deflate=True)
print(dst, n)
