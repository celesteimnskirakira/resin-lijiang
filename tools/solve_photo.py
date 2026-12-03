"""从参考照片反推：照片机位、水岸线、各层山脊的三维位置，输出 src/world/photo.json
用法: python3 -I tools/solve_photo.py  (在项目根目录)"""
import json, math, numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, median_filter, gaussian_filter1d

ROOT = __file__.rsplit('/tools/', 1)[0]
im = Image.open(f'{ROOT}/ref/photo.png').convert('RGB')
a = np.asarray(im).astype(float)
H, W = a.shape[:2]
lum = gaussian_filter(a @ [0.299, 0.587, 0.114], 0.7)
sky = np.array(json.load(open(f'{ROOT}/ref/skyline.json')), float)

# ---------- 水岸线（远岸和水面交界） ----------
water = np.zeros(W)
for u in range(W):
    if u < 425:
        col = gaussian_filter1d(lum[:, u], 1.0)
        g = np.diff(col[200:228])
        water[u] = 200 + int(np.argmax(g)) + 1
    else:
        water[u] = 217 + (u - 425) * 0.012
water = median_filter(water, 9)
water = gaussian_filter1d(water, 2)

# ---------- 左侧树林顶线 ----------
tree = np.full(W, np.nan)
for u in range(0, 300):
    col = lum[:, u]
    idx = np.where(col[140:215] < 62)[0]
    if len(idx):
        # 连续 4 像素都暗才算进树林
        for i in idx:
            if i + 4 < 75 and np.all(col[140 + i:140 + i + 4] < 62):
                tree[u] = 140 + i
                break
tree = median_filter(np.nan_to_num(tree, nan=water.mean()), 7)
tree = np.minimum(tree, water - 2)

# ---------- 机位 ----------
F = 554.0                      # 焦距（像素）
VFOV = 2 * math.degrees(math.atan(H / 2 / F))
PITCH = math.atan(24 / F)      # 抬头，水面地平线落在 v=200
CAM = np.array([0.0, 0.12, 3.0])
TAN = H / 2 / F
ASPECT = W / H

def ray(u, v):
    x = ((u + 0.5) / W * 2 - 1) * TAN * ASPECT
    y = (1 - (v + 0.5) / H * 2) * TAN
    c, s = math.cos(PITCH), math.sin(PITCH)
    d = np.array([x, y * c + s, y * s - c])
    return d / np.linalg.norm(d)

def on_water(u, v):
    d = ray(u, v)
    t = -CAM[1] / d[1]
    return CAM + d * t

def on_plane_z(u, v, z):
    d = ray(u, v)
    t = (z - CAM[2]) / d[2]
    return CAM + d * t

def project(p):
    d = np.asarray(p) - CAM
    c, s = math.cos(PITCH), math.sin(PITCH)
    # 逆旋转
    y = d[1] * c - d[2] * s * -1 * -1
    yc = d[1] * c + d[2] * s
    zc = -d[1] * s + d[2] * c
    xc = d[0]
    u = (xc / -zc / (TAN * ASPECT) + 1) / 2 * W - 0.5
    v = (1 - yc / -zc / TAN) / 2 * H - 0.5
    return u, v

# 自检：投影和反投影互逆
p = on_water(300, 260); uu, vv = project(p)
assert abs(uu - 300) < 1e-6 and abs(vv - 260) < 1e-6, (uu, vv)

shore = [on_water(u, water[u]) for u in range(W)]
shore_z = np.array([p[2] for p in shore])

# ---------- 山脊层 ----------
def layer(u0, u1, zfun, vfun, name, kind='karst', step=2):
    pts = []
    for u in range(u0, u1 + 1, step):
        uu = min(u, W - 1)
        z = zfun(uu)
        p = on_plane_z(uu, vfun(uu), z)
        pts.append([round(p[0], 4), round(p[1], 4), round(p[2], 4), round(float(shore_z[uu]), 4)])
    return {'name': name, 'kind': kind, 'crest': pts}

is_mtn = sky < tree - 2
layers = []
layers.append(layer(0, 300, lambda u: shore_z[u] - 0.16, lambda u: tree[u] - 0.6, 'treeline', 'trees'))
layers.append(layer(0, 42, lambda u: -2.55, lambda u: sky[u] - 0.6, 'A'))
layers.append(layer(36, 236, lambda u: -2.78, lambda u: sky[u] - 0.6, 'B'))
layers.append(layer(286, 432, lambda u: -2.98, lambda u: sky[u] - 0.6, 'M'))
layers.append(layer(422, W - 1, lambda u: max(-2.4, shore_z[u] - 0.55), lambda u: sky[u] - 0.6, 'E'))

# ---------- 竹筏上各部件的位置（落在水面的点 / 在某深度的点） ----------
def anchor(u, v):
    p = on_water(u, v); return [round(x, 4) for x in p]

raft = {
    'left': anchor(200, 259.5), 'right': anchor(320, 246.5),
    'lanternImg': [194, 237.5], 'anglerFeet': [262.5, 254], 'anglerTop': [261, 219.5],
    'cormorants': [[214, 251], [234, 251]], 'perched': [280, 221],
    'basket': [277.5, 246], 'netTip': [319, 245], 'netApex': [287, 227],
    'poleTop': [267, 234], 'poleEnd': [233, 252],
}

out = {
    'image': {'width': W, 'height': H},
    'camera': {'position': CAM.round(4).tolist(), 'pitch': PITCH, 'fov': VFOV, 'aspect': ASPECT},
    'skyline': sky.round(2).tolist(),
    'waterline': water.round(2).tolist(),
    'shore': [[round(p[0], 4), round(p[2], 4)] for p in shore[::4]] + [[round(shore[-1][0], 4), round(shore[-1][2], 4)]],
    'layers': layers,
    'raft': raft,
}
json.dump(out, open(f'{ROOT}/src/world/photo.json', 'w'))

print('vfov %.2f  pitch %.2f°' % (VFOV, math.degrees(PITCH)))
print('shore z range %.2f..%.2f  x range %.2f..%.2f' % (shore_z.min(), shore_z.max(), shore[0][0], shore[-1][0]))
for L in layers:
    c = np.array(L['crest'])
    print(L['name'], 'x %.2f..%.2f  y max %.2f  z %.2f..%.2f' % (c[:, 0].min(), c[:, 0].max(), c[:, 1].max(), c[:, 2].min(), c[:, 2].max()))
print('raft', raft['left'], raft['right'])
print('frame bottom on water z=%.2f' % on_water(284, 351)[2])
