#!/usr/bin/env python3
"""cloud2_iou.py - macro cloud silhouette IoU at 1/8 resolution (A3 FIX gate).
Purpose: compare the cloud mask of two same-cam still plates (A2 vs A3) after
  box-downsampling to 1/8 res; mask = cloud-vs-blue-sky (R >= B - 10).
Inputs: <old.png> <new.png>. Outputs: IoU, coverA, coverB, delta%.
Invariants: no resizing filters beyond 8x8 block mean; same threshold for both.
How to change safely: keep the mask rule and block size identical across arms."""
import sys
import numpy as np
from PIL import Image

a = np.asarray(Image.open(sys.argv[1]).convert('RGB'), dtype=np.float32)
b = np.asarray(Image.open(sys.argv[2]).convert('RGB'), dtype=np.float32)
h = (min(a.shape[0], b.shape[0]) // 8) * 8
w = (min(a.shape[1], b.shape[1]) // 8) * 8
def mask(im):
    small = im[:h, :w].reshape(h // 8, 8, w // 8, 8, 3).mean(axis=(1, 3))
    return small[:, :, 0] >= small[:, :, 2] - 10
ma, mb = mask(a), mask(b)
inter = np.logical_and(ma, mb).sum()
union = np.logical_or(ma, mb).sum()
print(f'IoU={inter / max(1, union):.4f} coverA={ma.mean():.3f} coverB={mb.mean():.3f} delta={100*(mb.mean()-ma.mean())/max(1e-6,ma.mean()):+.1f}%')
