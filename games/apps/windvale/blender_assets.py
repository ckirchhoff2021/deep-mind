"""云野纪 · WINDVALE — Blender Low-poly 精模资产生成脚本

用法（无头模式）：
  /Applications/Blender.app/Contents/MacOS/Blender --background --python blender_assets.py

输出：static/models/*.glb
  hero.glb            主角（节点：armR/armL/legR/legL/sword，关节枢轴已对齐）
  slime.glb           史莱姆（节点：body）
  guardian_slime.glb  紫晶守卫史莱姆
  golem.glb           石魔像（节点：armR/armL/legR/legL/core）
  guardian_golem.glb  紫晶守卫魔像
  shrine.glb          圣殿（节点：crystal，局部 z≈3.15）
  beacon.glb          中央灯塔（节点：crystal，z≈11.1）

约定：
  - 角色面向 Blender -Y（glTF 导出后在 three.js 中面向 +Z，与游戏 yaw 约定一致）
  - 单位 = 米，与游戏世界单位一致；脚底/底座位于 z=0
  - 全部 flat shading，低模风格；水晶/核心使用自发光材质
"""
import bpy
import math
import os
import random
from mathutils import Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "static", "models")
os.makedirs(OUT_DIR, exist_ok=True)


# ============================ 基础工具 ============================

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for collection in (bpy.data.meshes, bpy.data.materials, bpy.data.curves):
        for block in list(collection):
            if block.users == 0:
                collection.remove(block)
    bpy.context.scene.cursor.location = (0, 0, 0)


def make_mat(name, color, rough=0.92, metal=0.0, emission=None, estrength=2.0, specular=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Specular IOR Level"].default_value = specular if "Specular IOR Level" in bsdf.inputs else 0.5
    if emission:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = estrength
        else:
            bsdf.inputs["Emission"].default_value = (*emission, estrength)
    return m


def _added(name, material, loc, rot):
    obj = bpy.context.active_object
    obj.name = name
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(material)
    return obj


def add_box(name, material, size, loc=(0, 0, 0), rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0))
    obj = _added(name, material, loc, rot)
    obj.scale = size
    bpy.ops.object.transform_apply(scale=True)
    return obj


def add_cone(name, material, r1, r2, depth, verts, loc=(0, 0, 0), rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cone_add(
        vertices=verts, radius1=r1, radius2=r2, depth=depth, location=(0, 0, 0))
    return _added(name, material, loc, rot)


def add_ico(name, material, radius, loc=(0, 0, 0), rot=(0, 0, 0), subdiv=0):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=subdiv, radius=radius, location=(0, 0, 0))
    return _added(name, material, loc, rot)


def translate_verts(obj, dx, dy, dz):
    obj.data.transform(Matrix.Translation((dx, dy, dz)))
    obj.data.update()


def flat_shade(obj):
    me = obj.data
    try:
        me.shade_smooth = False
    except Exception:
        for p in me.polygons:
            p.use_smooth = False


def rockify(obj, amount, seed=1):
    """沿法线随机扰动顶点，制造岩石/有机感。"""
    rnd = random.Random(seed)
    me = obj.data
    for v in me.vertices:
        v.co += v.normal * rnd.uniform(-amount, amount)
    me.update()
    flat_shade(obj)


def join_objs(src, dst):
    bpy.ops.object.select_all(action='DESELECT')
    src.select_set(True)
    dst.select_set(True)
    bpy.context.view_layer.objects.active = dst
    bpy.ops.object.join()
    flat_shade(dst)


def parent_keep(child, parent):
    bpy.ops.object.select_all(action='DESELECT')
    child.select_set(True)
    parent.select_set(True)
    bpy.context.view_layer.objects.active = parent
    bpy.ops.object.parent_set(type='OBJECT', keep_transform=True)
    bpy.ops.object.select_all(action='DESELECT')


def export_glb(name):
    path = os.path.join(OUT_DIR, name + ".glb")
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        use_selection=True,
        export_apply=True,
    )
    size = os.path.getsize(path)
    print(f"[windvale] exported {path} ({size} bytes)")


# ============================ 主角 ============================

def build_hero():
    tunic = make_mat("tunic", (0.032, 0.216, 0.44), rough=0.85)
    hood = make_mat("hood", (0.015, 0.117, 0.255), rough=0.9)
    skin = make_mat("skin", (0.89, 0.62, 0.39), rough=0.75)
    pants = make_mat("pants", (0.09, 0.055, 0.04), rough=0.95)
    leather = make_mat("leather", (0.15, 0.075, 0.03), rough=0.95)
    steel = make_mat("steel", (0.72, 0.78, 0.82), rough=0.3, metal=0.7)
    gold = make_mat("gold", (0.72, 0.42, 0.09), rough=0.4, metal=0.6)
    dark = make_mat("dark", (0.02, 0.03, 0.05), rough=0.6)
    scarf = make_mat("scarf", (0.5, 0.07, 0.05), rough=0.85)

    # 腿（枢轴在髋部，网格向下延伸）
    for side, sx in (("legR", 0.13), ("legL", -0.13)):
        leg = add_box(side, pants, (0.17, 0.19, 0.66))
        translate_verts(leg, 0, 0, -0.33)
        boot = add_box(side + "_boot", leather, (0.19, 0.27, 0.15))
        translate_verts(boot, 0, -0.05, -0.66)
        join_objs(boot, leg)
        leg.location = (sx, 0, 0.76)

    # 躯干
    body = add_box("body", tunic, (0.5, 0.3, 0.56), loc=(0, 0, 1.06))
    belt = add_box("belt", leather, (0.52, 0.32, 0.09), loc=(0, 0, 0.84))
    buckle = add_box("buckle", gold, (0.1, 0.05, 0.06), loc=(0, -0.17, 0.84))
    collar = add_box("collar", scarf, (0.42, 0.34, 0.1), loc=(0, 0, 1.37))
    tail = add_box("scarf_tail", scarf, (0.16, 0.05, 0.32), loc=(0.1, 0.19, 1.16), rot=(0.25, 0, 0))
    padR = add_box("padR", leather, (0.2, 0.24, 0.12), loc=(0.31, 0, 1.33))
    padL = add_box("padL", leather, (0.2, 0.24, 0.12), loc=(-0.31, 0, 1.33))
    for o in (belt, buckle, collar, tail, padR, padL):
        join_objs(o, body)

    # 头（面向 -Y）
    head = add_box("head", skin, (0.34, 0.32, 0.34), loc=(0, 0, 1.56))
    eyeR = add_box("eyeR", dark, (0.055, 0.03, 0.07), loc=(0.085, -0.165, 1.585))
    eyeL = add_box("eyeL", dark, (0.055, 0.03, 0.07), loc=(-0.085, -0.165, 1.585))
    hoodCone = add_cone("hoodCone", hood, 0.3, 0.0, 0.46, 4, loc=(0, 0, 1.87), rot=(0, 0, math.pi / 4))
    brim = add_box("brim", hood, (0.42, 0.42, 0.06), loc=(0, 0, 1.72))
    for o in (eyeR, eyeL, hoodCone, brim):
        join_objs(o, head)

    # 手臂（枢轴在肩）
    for side, sx in (("armR", 0.33), ("armL", -0.33)):
        arm = add_box(side, tunic, (0.15, 0.17, 0.5))
        translate_verts(arm, 0, 0, -0.25)
        hand = add_box(side + "_hand", skin, (0.12, 0.13, 0.13))
        translate_verts(hand, 0, 0, -0.53)
        join_objs(hand, arm)
        arm.location = (sx, 0, 1.26)

    # 剑（挂在右臂下）
    blade = add_box("sword", steel, (0.06, 0.025, 0.92))
    translate_verts(blade, 0, 0, 0.62)
    guard = add_box("sword_guard", gold, (0.22, 0.07, 0.05))
    translate_verts(guard, 0, 0, 0.16)
    grip = add_box("sword_grip", leather, (0.055, 0.055, 0.17))
    translate_verts(grip, 0, 0, 0.06)
    pommel = add_ico("sword_pommel", gold, 0.045)
    translate_verts(pommel, 0, 0, -0.04)
    for o in (guard, grip, pommel):
        join_objs(o, blade)
    armR = bpy.data.objects["armR"]
    blade.location = (0.33, -0.1, 0.72)
    blade.rotation_euler = (0.3, 0, 0)
    parent_keep(blade, armR)

    for o in bpy.data.objects:
        flat_shade(o)


# ============================ 史莱姆 ============================

def build_slime(purple=False):
    tag = "guardian_slime" if purple else "slime"
    body_c = (0.42, 0.16, 0.62) if purple else (0.16, 0.45, 0.12)
    spike_c = (0.28, 0.09, 0.45) if purple else (0.07, 0.26, 0.06)
    body_m = make_mat(tag + "_body", body_c, rough=0.35, specular=0.9)
    spike_m = make_mat(tag + "_spike", spike_c, rough=0.7)
    dark_m = make_mat(tag + "_dark", (0.03, 0.04, 0.06), rough=0.5)
    eye_glow = (1.0, 0.75, 0.2) if purple else None
    eye_m = make_mat(tag + "_eye", (0.05, 0.06, 0.09), rough=0.4,
                     emission=eye_glow, estrength=1.6) if purple else dark_m

    body = add_ico("body", body_m, 0.62, loc=(0, 0, 0.5), subdiv=1)
    body.scale = (1, 1, 0.78)
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.transform_apply(scale=True)
    rockify(body, 0.035, seed=7 if purple else 3)

    eyeR = add_ico("eyeR", eye_m, 0.085, loc=(0.2, -0.48, 0.62), subdiv=1)
    eyeL = add_ico("eyeL", eye_m, 0.085, loc=(-0.2, -0.48, 0.62), subdiv=1)
    mouth = add_box("mouth", dark_m, (0.18, 0.04, 0.07), loc=(0, -0.55, 0.4))
    for o in (eyeR, eyeL, mouth):
        join_objs(o, body)

    n_spikes = 6 if purple else 5
    for i in range(n_spikes):
        a = (i / n_spikes) * math.pi * 2
        spike = add_cone(f"spike{i}", spike_m, 0.09, 0.0, 0.32, 4)
        spike.location = (math.cos(a) * 0.34, math.sin(a) * 0.34, 0.88)
        spike.rotation_euler = (math.sin(a) * 0.55, -math.cos(a) * 0.55, 0)
        join_objs(spike, body)

    if purple:
        # 守卫头顶悬浮紫晶碎片
        shard = add_ico("shard", make_mat("shard_m", (0.75, 0.4, 1.0),
                                           emission=(0.6, 0.2, 1.0), estrength=2.4),
                        0.16, loc=(0, 0, 1.35))
        shard.scale = (1, 1, 1.6)
        bpy.ops.object.select_all(action='DESELECT')
        shard.select_set(True)
        bpy.context.view_layer.objects.active = shard
        bpy.ops.object.transform_apply(scale=True)
        join_objs(shard, body)
    flat_shade(body)


# ============================ 石魔像 ============================

def build_golem(purple=False):
    tag = "guardian_golem" if purple else "golem"
    stone_c = (0.24, 0.16, 0.3) if purple else (0.26, 0.28, 0.32)
    moss_c = (0.13, 0.3, 0.1)
    glow_c = (0.85, 0.4, 1.0) if purple else (1.0, 0.55, 0.12)
    stone = make_mat(tag + "_stone", stone_c, rough=1.0)
    stone2 = make_mat(tag + "_stone2", tuple(c * 0.85 for c in stone_c), rough=1.0)
    moss = make_mat(tag + "_moss", moss_c, rough=1.0)
    glow = make_mat(tag + "_glow", glow_c, emission=glow_c, estrength=2.6, rough=0.4)
    dark = make_mat(tag + "_dark", (0.03, 0.03, 0.05))

    # 腿（枢轴在髋）
    for side, sx in (("legR", 0.24), ("legL", -0.24)):
        leg = add_box(side, stone2, (0.3, 0.34, 0.55))
        translate_verts(leg, 0, 0, -0.27)
        rockify(leg, 0.045, seed=11 if side == "legR" else 13)
        leg.location = (sx, 0, 0.62)

    # 躯干（巨石）
    body = add_ico("body", stone, 0.6, loc=(0, 0, 1.16), subdiv=1)
    body.scale = (1.05, 0.8, 0.92)
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.transform_apply(scale=True)
    rockify(body, 0.075, seed=17)
    # 苔藓
    for i, (mx, my, mz, mr) in enumerate((
        (0.35, 0.25, 1.5, 0.13), (-0.4, 0.1, 1.35, 0.11), (0.1, 0.42, 1.42, 0.1))):
        m = add_ico(f"moss{i}", moss, mr, loc=(mx, my, mz), subdiv=0)
        join_objs(m, body)
    # 胸前符文
    rune = add_box("rune", glow, (0.06, 0.03, 0.34), loc=(0.16, -0.5, 1.22), rot=(0, 0, 0.25))
    rune2 = add_box("rune2", glow, (0.06, 0.03, 0.3), loc=(-0.17, -0.5, 1.18), rot=(0, 0, -0.3))
    join_objs(rune, body)
    join_objs(rune2, body)

    # 头
    head = add_box("head", stone, (0.42, 0.4, 0.36), loc=(0, 0, 1.78))
    rockify(head, 0.035, seed=19)
    eyeR = add_box("eyeR", glow, (0.1, 0.035, 0.06), loc=(0.11, -0.2, 1.8))
    eyeL = add_box("eyeL", glow, (0.1, 0.035, 0.06), loc=(-0.11, -0.2, 1.8))
    join_objs(eyeR, head)
    join_objs(eyeL, head)

    # 手臂（枢轴在肩，末端石拳）
    for side, sx, seed in (("armR", 0.62, 23), ("armL", -0.62, 29)):
        arm = add_box(side, stone2, (0.26, 0.28, 0.8))
        translate_verts(arm, 0, 0, -0.4)
        rockify(arm, 0.05, seed=seed)
        fist = add_ico(side + "_fist", stone, 0.21, subdiv=0)
        translate_verts(fist, 0, 0, -0.82)
        rockify(fist, 0.045, seed=seed + 1)
        join_objs(fist, arm)
        arm.location = (sx, 0, 1.45)

    # 能量核心
    core = add_ico("core", glow, 0.17, loc=(0, -0.46, 1.12), subdiv=0)

    if purple:
        # 守卫肩刺
        for side, sx in (("spikeR", 0.5), ("spikeL", -0.5)):
            sp = add_cone(side, stone, 0.14, 0.0, 0.55, 4, loc=(sx, 0.05, 1.62),
                          rot=(0.2 if sx > 0 else -0.2, 0, 0))
            join_objs(sp, body)

    for o in bpy.data.objects:
        flat_shade(o)


# ============================ 圣殿 ============================

def build_shrine():
    stone = make_mat("shrine_stone", (0.38, 0.36, 0.33), rough=1.0)
    stone2 = make_mat("shrine_stone2", (0.32, 0.3, 0.28), rough=1.0)
    crystal_m = make_mat("shrine_crystal", (0.16, 0.75, 0.85), rough=0.25,
                         emission=(0.1, 0.7, 0.85), estrength=2.2)

    base = add_cone("base", stone, 3.9, 3.4, 0.55, 8, loc=(0, 0, 0.275))
    step = add_cone("step", stone2, 2.9, 2.5, 0.4, 8, loc=(0, 0, 0.72))
    join_objs(step, base)

    rnd = random.Random(42)
    pillars = None
    for i in range(6):
        a = (i / 6) * math.pi * 2
        h = 2.3 + (i % 2) * 0.5 + rnd.uniform(-0.1, 0.1)
        p = add_box(f"pillar{i}", stone2, (0.5, 0.5, h))
        p.location = (math.cos(a) * 3.1, math.sin(a) * 3.1, h / 2 + 0.5)
        p.rotation_euler = (rnd.uniform(-0.04, 0.04), rnd.uniform(-0.04, 0.04), a)
        cap = add_box(f"cap{i}", stone, (0.62, 0.62, 0.16),
                      loc=(math.cos(a) * 3.1, math.sin(a) * 3.1, h + 0.56))
        cap.rotation_euler = (0, 0, a + 0.5)
        join_objs(cap, p)
        rockify(p, 0.03, seed=100 + i)
        if pillars is None:
            pillars = p
            p.name = "pillars"
        else:
            join_objs(p, pillars)

    pedestal = add_cone("pedestal", stone, 0.8, 0.55, 1.5, 6, loc=(0, 0, 1.6))
    rockify(pedestal, 0.025, seed=77)

    crystal = add_ico("crystal", crystal_m, 0.62, loc=(0, 0, 3.15), subdiv=0)
    crystal.scale = (1, 1, 1.35)
    bpy.ops.object.select_all(action='DESELECT')
    crystal.select_set(True)
    bpy.context.view_layer.objects.active = crystal
    bpy.ops.object.transform_apply(scale=True)

    # 悬浮符文碎石
    for i, (sz, zz, rot) in enumerate((
        ((0.24, 0.07, 0.32), 2.7, (0.4, 0.2, 0.8)),
        ((0.2, 0.06, 0.26), 3.4, (0.9, 0.5, 0.1)),
        ((0.18, 0.05, 0.24), 3.95, (0.2, 0.8, 0.5)))):
        shard = add_box(f"shard{i}", stone2, sz, loc=(math.cos(i * 2.1) * 1.15,
                                                      math.sin(i * 2.1) * 1.15, zz), rot=rot)
        shard.name = f"shard{i}"

    for o in bpy.data.objects:
        flat_shade(o)


# ============================ 中央灯塔 ============================

def build_beacon():
    stone = make_mat("beacon_stone", (0.33, 0.35, 0.4), rough=1.0)
    stone2 = make_mat("beacon_stone2", (0.28, 0.3, 0.35), rough=1.0)
    gold = make_mat("beacon_gold", (0.75, 0.5, 0.12), rough=0.45, metal=0.5)
    crystal_m = make_mat("beacon_crystal", (1.0, 0.72, 0.25), rough=0.2,
                         emission=(1.0, 0.55, 0.1), estrength=3.0)

    tower = add_cone("tower", stone, 2.6, 1.6, 9.0, 7, loc=(0, 0, 4.5))
    rockify(tower, 0.06, seed=51)
    rim = add_cone("rim", stone2, 1.7, 2.2, 0.8, 7, loc=(0, 0, 9.2))
    join_objs(rim, tower)

    for i in range(4):
        a = (i / 4) * math.pi * 2 + 0.4
        sp = add_cone(f"spike{i}", stone2, 0.34, 0.0, 2.6, 4,
                      loc=(math.cos(a) * 1.9, math.sin(a) * 1.9, 10.2))
        sp.rotation_euler = (math.sin(a) * 0.12, -math.cos(a) * 0.12, 0)
        join_objs(sp, tower)

    # 金色符文环
    for i in range(4):
        a = (i / 4) * math.pi * 2 + 0.8
        rune = add_box(f"rune{i}", gold, (0.5, 0.08, 0.3),
                       loc=(math.cos(a) * 2.05, math.sin(a) * 2.05, 8.6), rot=(0, 0, a))
        join_objs(rune, tower)

    # 基座碎石
    rnd = random.Random(9)
    for i in range(5):
        a = rnd.uniform(0, math.pi * 2)
        r = rnd.uniform(2.6, 3.6)
        rock = add_ico(f"rock{i}", stone2, rnd.uniform(0.35, 0.7),
                       loc=(math.cos(a) * r, math.sin(a) * r, 0.15), subdiv=0)
        rockify(rock, 0.1, seed=60 + i)
        join_objs(rock, tower)

    crystal = add_ico("crystal", crystal_m, 1.05, loc=(0, 0, 11.1), subdiv=0)
    crystal.scale = (1, 1, 1.25)
    bpy.ops.object.select_all(action='DESELECT')
    crystal.select_set(True)
    bpy.context.view_layer.objects.active = crystal
    bpy.ops.object.transform_apply(scale=True)

    for o in bpy.data.objects:
        flat_shade(o)


# ============================ 主流程 ============================

ASSETS = (
    ("hero", build_hero),
    ("slime", lambda: build_slime(False)),
    ("guardian_slime", lambda: build_slime(True)),
    ("golem", lambda: build_golem(False)),
    ("guardian_golem", lambda: build_golem(True)),
    ("shrine", build_shrine),
    ("beacon", build_beacon),
)

def main():
    for name, builder in ASSETS:
        clear_scene()
        builder()
        export_glb(name)
    print("[windvale] all assets exported:")
    for f in sorted(os.listdir(OUT_DIR)):
        if f.endswith(".glb"):
            print(f"  - {f} ({os.path.getsize(os.path.join(OUT_DIR, f))} bytes)")

main()
