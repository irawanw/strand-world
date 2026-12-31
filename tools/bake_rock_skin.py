# bake_rock_skin.py <source dir> <out dir> - packs the close-up stone and moss scans of shaders/lib/rockSkin.glsl.
# Inputs (2K JPG, CC0): <source dir>/scan/mossy_rock/{Diffuse,nor_gl,arm}.jpg from polyhaven.com/a/mossy_rock,
#   <source dir>/scan/moss/Moss002_2K-JPG_*.jpg from ambientcg.com/a/Moss002. Output: stone.webp, moss.webp (1024 px).
# RGB = (tone, normal along +u, normal along +v image-down); tone = luma with everything wider than ~1/6 tile flattened, mean 0.5
from PIL import Image,ImageFilter; import numpy as np,sys,os
S=sys.argv[1]; out=sys.argv[2]; os.makedirs(out,exist_ok=True)
def blur(a,r):
    f=np.fft.rfft2(a); n=a.shape[0]; ky=np.fft.fftfreq(n)[:,None]; kx=np.fft.rfftfreq(n)[None]; return np.fft.irfft2(f*np.exp(-2*(np.pi*r)**2*(kx*kx+ky*ky)),s=a.shape)
for name,c,n,ao in (('stone','mossy_rock/Diffuse.jpg','mossy_rock/nor_gl.jpg','mossy_rock/arm.jpg'),('moss','moss/Moss002_2K-JPG_Color.jpg','moss/Moss002_2K-JPG_NormalGL.jpg','moss/Moss002_2K-JPG_AmbientOcclusion.jpg')):
    A=np.asarray(Image.open(f'{S}/scan/{c}').convert('RGB').resize((1024,1024),3),float)/255; l=(A**2.2)@[.2126,.7152,.0722]
    a=np.asarray(Image.open(f'{S}/scan/{ao}').convert('RGB').resize((1024,1024),3),float)[...,0]/255
    l=l*(0.4+0.6*a); l=l/np.maximum(blur(l,170 if name=='stone' else 120),1e-3); t=np.clip(l*0.5,0,1); print(name,'linear mean',(A**2.2).mean((0,1)).round(3),'tone',t.mean().round(3),t.std().round(3))
    N=np.asarray(Image.open(f'{S}/scan/{n}').convert('RGB').resize((1024,1024),3),float)/255
    o=np.stack([t,N[...,0],1-N[...,1]],-1); Image.fromarray((o*255+.5).clip(0,255).astype('uint8')).save(f'{out}/{name}.webp',quality=88,method=6); print(os.path.getsize(f'{out}/{name}.webp'))
