#!/usr/bin/env python3
"""lab_sheets.py - compose the side-by-side sheets from the plant lab plates.

Usage: lab_sheets.py <plate dir> <output dir> [daisy|dandelion|yarrow|poppy]. Each sheet: photo left,
ours right, 800x800 each, plain RGB, ours at 1:1. The reference files are local only."""
import sys
from PIL import Image

plates, out = sys.argv[1], sys.argv[2]
plant = sys.argv[3] if len(sys.argv) > 3 else 'daisy'
REF = 'reference/daisy/'
# sheet: (plate, reference file, ref centre x, y, ref half size in px)
SHEETS = {
    'daisy_side_vs_ref': ('side', 'daisy_pixabay.jpg', 371, 678, 400),
    'daisy_head_vs_ref': ('head', 'daisy_pexels.jpg', 540, 1190, 560),
    'daisy_dome_vs_ref': ('dome', 'daisy_pexels.jpg', 530, 1140, 190),
    'daisy_petal_vs_ref': ('petal', 'daisy_pexels.jpg', 300, 1230, 210),
}
# dandelion: the user's photos, already cropped to 800x800 in bench/review/ref/
DAND_CROPS = {
    'dand_top_vs_ref': ('top', 'dan_top'),
    'dand_side_vs_ref': ('side', 'dan_low'),
    'dand_head_vs_ref': ('head', 'dan_head'),
    'dand_dome_vs_ref': ('dome', 'dan_centre'),
    'dand_petal_vs_ref': ('petal', 'dan_rimtip'),
    'dand_leaf_vs_ref': ('leaf', 'dan_leaf'),
}
# yarrow: the user's photos, uncropped, so the ref is fitted to height 800
YAR_CROPS = {
    'yar_top_vs_ref': ('top', 'yar_top'),
    'yar_cluster_vs_ref': ('head', 'yar_cluster'),
    'yar_floret_vs_ref': ('petal', 'yar_floret'),
    'yar_stem_vs_ref': ('side', 'yar_stem'),
}
# poppy (docs/G13_HABITAT.md 7): the hq_ref2 head, cut at full resolution
POP_CROPS = {
    'pop_head45_vs_ref': ('three45', 'ref2_head45'),
    'pop_centre_vs_ref': ('centre', 'ref2_centre'),
    'pop_bud_vs_ref': ('bud', 'ref2_bud'),
}
if plant == 'poppy':
    for name, (plate, crop) in POP_CROPS.items():
        ref = Image.open(f'bench/review/refcrops/{crop}.png').convert('RGB')
        w = max(1, round(ref.width * 800 / ref.height))
        sheet = Image.new('RGB', (1600, 800), (40, 40, 40))
        sheet.paste(ref.resize((min(w, 800), 800), Image.LANCZOS), (0, 0))
        sheet.paste(Image.open(f'{plates}/{plate}.png').convert('RGB'), (800, 0))
        sheet.save(f'{out}/{name}.png')
        print('wrote', f'{out}/{name}.png')
    sys.exit(0)
if plant == 'yarrow':
    for name, (plate, crop) in YAR_CROPS.items():
        ref = Image.open(f'bench/review/ref/{crop}.png').convert('RGB')
        w = max(1, round(ref.width * 800 / ref.height))
        sheet = Image.new('RGB', (1600, 800), (40, 40, 40))
        sheet.paste(ref.resize((min(w, 800), 800), Image.LANCZOS), (0, 0))
        sheet.paste(Image.open(f'{plates}/{plate}.png').convert('RGB'), (800, 0))
        sheet.save(f'{out}/{name}.png')
        print('wrote', f'{out}/{name}.png')
    sys.exit(0)
if plant == 'dandelion':
    for name, (plate, crop) in DAND_CROPS.items():
        sheet = Image.new('RGB', (1600, 800))
        sheet.paste(Image.open(f'bench/review/ref/{crop}.png').convert('RGB').resize((800, 800)), (0, 0))
        sheet.paste(Image.open(f'{plates}/{plate}.png').convert('RGB'), (800, 0))
        sheet.save(f'{out}/{name}.png')
        print('wrote', f'{out}/{name}.png')
    sys.exit(0)
for name, (plate, ref, cx, cy, half) in SHEETS.items():
    ours = Image.open(f'{plates}/{plate}.png').convert('RGB')
    photo = Image.open(REF + ref).convert('RGB').crop((cx - half, cy - half, cx + half, cy + half))
    photo = photo.resize((800, 800), Image.LANCZOS)
    sheet = Image.new('RGB', (1600, 800))
    sheet.paste(photo, (0, 0))
    sheet.paste(ours, (800, 0))
    sheet.save(f'{out}/{name}.png')
    print('wrote', f'{out}/{name}.png')
