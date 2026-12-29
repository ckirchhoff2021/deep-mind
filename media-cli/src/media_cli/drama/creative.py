"""Drama scriptwriting, art-style anchors, and Seedance native-audio shot prompt builder."""
from __future__ import annotations

import json
import os
import re
from typing import Any

from openai import OpenAI

from media_cli.core.config import Settings, strip_proxy_env
from media_cli.core.output import EXIT_API, EXIT_USAGE, MediaCLIError, log

DEFAULT_ART_STYLE = "3d_cartoon"
_NON_REAL = "非真人照片，虚构角色，严禁真人照片质感、真实摄影人像、写实胶片感"

ART_STYLES: list[dict[str, str]] = [
    {
        "id": "3d_cartoon",
        "label": "3D卡通",
        "desc": "皮克斯/迪士尼式 3D CG 动画电影",
        "anchor": "3D CG动画电影风格，皮克斯/迪士尼式卡通渲染，造型圆润可爱、柔和电影级体积光，三维动画渲染质感",
        "char": "画面必须是3D CG动画/卡通渲染质感（类似皮克斯、迪士尼动画电影角色），严禁真人照片质感、真实摄影人像、写实胶片感",
        "stylize": "把这张人物图像转换成3D CG动画电影风格：保持五官特征、发型、服装与姿势不变，渲染为皮克斯式卡通动画质感，非真人照片",
    },
    {
        "id": "anime",
        "label": "日系动漫",
        "desc": "新海诚/京阿尼式 2D 赛璐璐动画",
        "anchor": "日系2D动画风格，赛璐璐平涂配细腻高光，干净描线，色彩清透明亮，二维手绘动画质感，绝非真人实拍",
        "char": "画面必须是日系2D赛璐璐动漫画风（类似新海诚、京都动画角色），严禁真人照片质感、真实摄影人像、写实胶片感",
        "stylize": "把这张人物图像转换成日系2D赛璐璐动漫风格：保持五官、发型、服装与姿势不变，二维平涂干净描线，非真人照片",
    },
    {
        "id": "us_comic",
        "label": "美式漫画",
        "desc": "平行宇宙式潮流漫画",
        "anchor": "美式3D渲染漫画电影风格，粗重描边、撞色分色、网点与速度线元素，潮流卡通渲染质感，绝非真人实拍",
        "char": "画面必须是美式风格化漫画/卡通电影质感，粗描边、撞色、网点，严禁真人照片质感",
        "stylize": "把这张人物图像转换成美式3D潮流漫画风格：保留五官与服装，加入粗描边与漫画网点，非真人照片",
    },
    {
        "id": "chibi",
        "label": "Q版萌系",
        "desc": "二头身 Chibi 可爱卡通",
        "anchor": "Q版Chibi二头身卡通风格，头部较大、表情夸张可爱，圆润柔和配色，玩偶式卡通渲染，绝非真人实拍",
        "char": "画面必须是Q版Chibi二头身萌系卡通，严禁真人照片质感",
        "stylize": "把这张人物图像转换成Q版Chibi二头身萌系卡通形象，圆润可爱，非真人照片",
    },
    {
        "id": "flat",
        "label": "扁平插画",
        "desc": "现代矢量扁平商业插画",
        "anchor": "现代矢量扁平插画风格，几何块面造型、干净纯色与柔和渐变、简洁描边，绝非真人实拍",
        "char": "画面必须是矢量扁平商业插画风格，严禁真人照片质感",
        "stylize": "把这张人物图像转换成现代矢量扁平插画风格，保留发型与服装特征，非真人照片",
    },
    {
        "id": "watercolor",
        "label": "水彩绘本",
        "desc": "手绘水彩儿童绘本",
        "anchor": "手绘水彩绘本插画风格，水彩晕染笔触与纸纹，柔和淡雅配色与留白，温暖童话感，绝非真人实拍",
        "char": "画面必须是手绘水彩绘本插画风格，严禁真人照片质感",
        "stylize": "把这张人物图像转换成手绘水彩绘本插画风格，水彩晕染纸纹质感，非真人照片",
    },
    {
        "id": "clay",
        "label": "黏土定格",
        "desc": "阿德曼式黏土定格动画",
        "anchor": "黏土定格动画风格，手工黏土/软陶捏制偶人，微缩实景布光，绝非真人实拍",
        "char": "画面必须是手工黏土/软陶定格动画偶风格，严禁真人照片质感",
        "stylize": "把这张人物图像转换成手工黏土/软陶定格动画偶风格，微缩实景布光，非真人照片",
    },
    {
        "id": "ink",
        "label": "水墨国风",
        "desc": "中国水墨丹青动画",
        "anchor": "中国水墨动画风格，写意水墨丹青，浓淡墨色晕染与毛笔线条，宣纸留白点缀淡彩，绝非真人实拍",
        "char": "画面必须是中国写意水墨动画风格，严禁真人照片质感",
        "stylize": "把这张人物图像转换成中国写意水墨动画风格，浓淡墨色晕染与宣纸质感，非真人照片",
    },
    {
        "id": "pixel",
        "label": "像素艺术",
        "desc": "复古 16-bit 像素动画",
        "anchor": "复古16-bit像素艺术风格，清晰方形像素颗粒与有限调色板，复古游戏过场动画感，绝非真人实拍",
        "char": "画面必须是复古16-bit像素艺术角色立绘风格，严禁真人照片质感",
        "stylize": "把这张人物图像转换成复古16-bit像素艺术风格，非真人照片",
    },
]

_ART_STYLE_MAP = {s["id"]: s for s in ART_STYLES}

THEMES: dict[str, dict[str, str]] = {
    "gufeng": {
        "label": "古风武侠",
        "directive": "古风武侠：古代江湖、门派、茶馆驿站；人物着古装、简短有古韵的对白；重情义与侠义取舍，避免现代器物",
    },
    "urban": {
        "label": "现代都市",
        "directive": "现代都市：当代城市写字楼、地铁、咖啡馆、市井生活；现代服装、口语化对白；聚焦普通人现实处境与情感成长",
    },
    "dushi": {
        "label": "现代都市",
        "directive": "现代都市：当代城市写字楼、地铁、咖啡馆、市井生活；现代服装、口语化对白；聚焦普通人现实处境与情感成长",
    },
    "noir": {
        "label": "悬疑暗黑",
        "directive": "悬疑烧脑：谜题、伏笔与反转驱动；雨夜、封闭空间、强光影对比；对白暗藏机锋，结尾意外且逻辑自洽",
    },
    "xuanyi": {
        "label": "悬疑烧脑",
        "directive": "悬疑烧脑：谜题、伏笔与反转驱动；雨夜、封闭空间、强光影对比；对白暗藏机锋，结尾意外且逻辑自洽",
    },
    "bright": {
        "label": "温暖治愈",
        "directive": "温暖治愈：暖色调柔光，日常善意、和解与陪伴；对白真诚自然，情绪由低落渐转温暖",
    },
    "zhiyu": {
        "label": "温暖治愈",
        "directive": "温暖治愈：暖色调柔光，日常善意、和解与陪伴；对白真诚自然，情绪由低落渐转温暖",
    },
    "kehuan": {
        "label": "科幻未来",
        "directive": "科幻未来：近未来或星际背景，AI、赛博都市或太空舱；围绕科技与人的情感抉择展开",
    },
    "epic": {
        "label": "史诗传奇",
        "directive": "史诗传奇：宏大时代或神话背景，英雄征途与宿命取舍；大场面厚重质感，仪式感强",
    },
}

_REAL_WORDS = (
    ("真人照片质感", "动画渲染质感"),
    ("真实摄影人像", "动画人物形象"),
    ("真实人像", "动画人物形象"),
    ("胶片颗粒", "动画颗粒"),
    ("胶片感", "动画电影感"),
    ("胶片", "动画电影"),
    ("写实质感", "风格化质感"),
    ("写实风格", "风格化风格"),
    ("写实", "风格化"),
    ("实拍", "动画画面"),
    ("真人", "动画人物"),
    ("照片感", "插画感"),
)

DEFAULT_MALE_VOICE = "ICL_zh_male_zhangjianxiake_tob"
DEFAULT_FEMALE_VOICE = "zh_female_wenrouxiaoya_moon_bigtts"

MALE_VOICE_MAP = {
    "少年": "ICL_zh_male_shuanglangshaonian_tob",
    "爽朗": "ICL_zh_male_shuanglangshaonian_tob",
    "清朗": "ICL_zh_male_shuanglangshaonian_tob",
    "侠客": "ICL_zh_male_zhangjianxiake_tob",
    "公子": "ICL_zh_male_zhangjianxiake_tob",
    "青年": "zh_male_yangguangqingnian_moon_bigtts",
    "阳光": "zh_male_yangguangqingnian_moon_bigtts",
    "冷峻": "ICL_zh_male_lengjungaozhi_tob",
    "孤傲": "ICL_zh_male_gugaogongzi_tob",
    "沉稳": "zh_male_bv139_audiobook_ummv3_bigtts",
    "老者": "zh_male_bv139_audiobook_ummv3_bigtts",
    "旁白": "zh_male_jieshuonansheng_mars_bigtts",
    "磁性": "zh_male_jieshuonansheng_mars_bigtts",
}

FEMALE_VOICE_MAP = {
    "奶奶": "ICL_zh_female_heainainai_tob",
    "婆婆": "ICL_zh_female_heainainai_tob",
    "御姐": "zh_female_gaolengyujie_moon_bigtts",
    "高冷": "zh_female_gaolengyujie_moon_bigtts",
    "成熟": "ICL_zh_female_chengshujiejie_tob",
    "女王": "ICL_zh_female_jiaohannvwang_tob",
    "少女": "zh_female_gufengshaoyu_mars_bigtts",
    "古风": "zh_female_gufengshaoyu_mars_bigtts",
    "英气": "zh_female_gufengshaoyu_mars_bigtts",
    "活泼": "ICL_zh_female_huoponvhai_tob",
    "甜美": "zh_female_tianmeixiaoyuan_moon_bigtts",
    "温柔": "zh_female_wenrouxiaoya_moon_bigtts",
    "温婉": "ICL_zh_female_wenrouwenya_tob",
}

SCRIPT_SYSTEM = """你是资深剧情短视频编剧，精通短片创作与 AI 视频生成分镜设计。请严格按以下方法论创作：
1. 黄金三秒：第一个镜头必须有视觉或情绪钩子，禁止缓慢铺垫。
2. 角色克制：主要角色 2-3 个，每人有鲜明外观特征与记忆点。
3. 外观锁定：每个角色必须有一段完整外观描述（年龄/发型发色/服装配色款式/配饰/气质），用于跨镜头一致性。
4. 分镜节奏：每段建议 6 秒（高潮可 8 秒），含场景建立(0-2s) + 人物表演与对白(2-6s)，动作具体且有明确运镜。
5. 对白自然简短：每句不超过 20 字，通过自然对话推进剧情，避免说教。
6. 审核规避：不写血腥暴力直白打斗，改为“对峙/切磋/剑舞交错/张力氛围”。
7. 原生音频设计：本短剧使用 Seedance 视频原生音频（不使用外部 TTS 配音）。每个角色需给出稳定的自然语言音色特征（voice_hint），每个镜头需给出贴合场景的环境音/音效提示（sound），让对白、口型与环境声自然融合。
8. 分镜衔接设计：为每个镜头指定与上一镜的衔接方式 `transition_from_prev`（首镜为 `none`；仅当剧情需要同一场景同一动作无缝顺延上一镜结尾画面时设为 `continuous` 并令 `use_prev_tail_frame` 为 `true`；正反打/切景别/换角度用 `cut` 且 `use_prev_tail_frame` 为 `false`；换时间地点用 `scene_change` 且 `use_prev_tail_frame` 为 `false`）。尾帧传递必须结合剧情需要，切勿滥用。

只输出一个合法 JSON 对象（不要 markdown 代码块，不要其他解释）：
{
  "title": "片名",
  "genre": "题材标签",
  "logline": "一句话梗概",
  "theme": "核心情感或哲思",
  "style_anchor": "全片统一视觉风格描述（色调/质感/光感/运镜基调）",
  "bgm_style": "gufeng|urban|suspense|bright|epic",
  "characters": [
    {
      "name": "角色名",
      "role": "主角/伙伴/对手",
      "appearance": "完整外观描述",
      "tag": "记忆点标签",
      "gender": "男|女",
      "voice_hint": "自然语言音色特征（如：清朗少年音/低沉磁性男声/温柔清脆少女声，供视频原生音频保持角色声线一致）"
    }
  ],
  "shots": [
    {
      "index": 1,
      "title": "镜头标题",
      "camera": "景别与运镜",
      "scene": "场景地点+光线+环境细节",
      "duration": 6,
      "transition_from_prev": "none|continuous|cut|scene_change",
      "use_prev_tail_frame": false,
      "characters": ["出场角色名"],
      "action": "人物动作、表情变化、对白表演与镜头运动",
      "emotion": "情绪标签",
      "sound": "环境音与音效提示（如：细雨敲窗、茶水倾注、微风拂叶）",
      "dialogues": [
        {"character": "角色名", "text": "简短自然对白", "start_offset": 2.0}
      ]
    }
  ]
}"""


def get_art_style(art_style: str | None) -> dict[str, str]:
    return _ART_STYLE_MAP.get(art_style or "", _ART_STYLE_MAP[DEFAULT_ART_STYLE])


def art_style_anchor(art_style: str | None) -> str:
    return f"{get_art_style(art_style)['anchor']}，{_NON_REAL}"


def sanitize_nonreal(text: str | None) -> str:
    out = text or ""
    for bad, good in _REAL_WORDS:
        out = out.replace(bad, good)
    return out


def pick_voice(hint: str, gender: str = "") -> str:
    h = hint or ""
    g = "女" if "女" in (gender or "") else ("男" if "男" in (gender or "") else "")
    table = FEMALE_VOICE_MAP if g == "女" else (MALE_VOICE_MAP if g == "男" else {**FEMALE_VOICE_MAP, **MALE_VOICE_MAP})
    for k, vid in table.items():
        if k in h:
            return vid
    if g == "女" or any(w in h for w in ("女", "娘", "姐", "妹", "姑", "婆", "奶")):
        return DEFAULT_FEMALE_VOICE
    return DEFAULT_MALE_VOICE


def _extract_json(raw: str) -> dict[str, Any]:
    text = (raw or "").strip()
    if not text:
        raise ValueError("Empty LLM response")
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if m:
        text = m.group(1).strip()
    first, last = text.find("{"), text.rfind("}")
    if first != -1 and last > first:
        text = text[first : last + 1]
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        cleaned = re.sub(r",\s*([}\]])", r"\1", text)
        return json.loads(cleaned)


def call_brain_json(settings: Settings, system_prompt: str, user_prompt: str) -> dict[str, Any]:
    strip_proxy_env()
    ep = settings.brain_endpoint()
    if not ep.ready:
        raise MediaCLIError(
            "Brain LLM not configured (need BRAIN_API_URL, BRAIN_API_KEY, BRAIN_MODEL_NAME).",
            code="CONFIG_MISSING",
            exit_code=EXIT_USAGE,
        )
    client = OpenAI(base_url=ep.base_url, api_key=ep.api_key, timeout=180.0)
    last_err: Exception | None = None
    for attempt in range(1, 3):
        try:
            resp = client.chat.completions.create(
                model=ep.model,
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                temperature=0.8 if attempt == 1 else 0.4,
            )
            raw = (resp.choices[0].message.content or "").strip()
            return _extract_json(raw)
        except Exception as exc:
            last_err = exc
            log(f"Brain LLM attempt {attempt} failed: {exc}")
    raise MediaCLIError(f"Brain LLM call failed after 2 retries: {last_err}", code="API_ERROR", exit_code=EXIT_API)


def generate_script(
    settings: Settings,
    *,
    concept: str,
    num_shots: int = 6,
    style: str = "gufeng",
    art_style: str = DEFAULT_ART_STYLE,
    ratio: str = "16:9",
    resolution: str = "1080p",
) -> dict[str, Any]:
    anchor = art_style_anchor(art_style)
    theme = THEMES.get(style, THEMES["urban"])
    user_prompt = (
        f"创意/主题：{concept}\n"
        f"题材类型（严格遵守）：{theme['directive']}\n"
        f"美术画风（必须严格遵守，严禁真人实拍/写实摄影感）：{anchor}\n"
        f"画面比例：{ratio}，分辨率：{resolution}\n"
        f"请生成 {num_shots} 个分镜，每段建议时长 6 秒（高潮可 8 秒），总时长约 {num_shots * 6} 秒。\n"
        "注意：首句对白从 2 秒后开始；相邻镜头过渡自然；角色外观与 style_anchor 禁止出现真人/写实/照片/胶片词汇。"
    )
    data = call_brain_json(settings, SCRIPT_SYSTEM, user_prompt)
    data["art_anchor"] = anchor
    data["theme_type"] = theme["label"]
    data["audio_mode"] = "seedance_native"
    for idx, s in enumerate(data.get("shots", []), start=1):
        if idx == 1:
            s["transition_from_prev"] = "none"
            s["use_prev_tail_frame"] = False
        else:
            tr = str(s.get("transition_from_prev") or "cut").strip().lower()
            if tr not in ("continuous", "cut", "scene_change"):
                tr = "cut"
            s["transition_from_prev"] = tr
            # Plot-driven: only allow prev tail frame when explicitly requested for continuous shots
            s["use_prev_tail_frame"] = bool(s.get("use_prev_tail_frame", False)) and tr == "continuous"
    return data


def build_shot_prompts(script_data: dict[str, Any]) -> list[dict[str, Any]]:
    art_anchor = script_data.get("art_anchor", "")
    style_anchor = sanitize_nonreal(script_data.get("style_anchor", ""))
    char_objs = {c["name"]: c for c in script_data.get("characters", [])}
    shots = script_data.get("shots", [])

    for idx, shot in enumerate(shots, start=1):
        shot["index"] = idx
        dur = int(shot.get("duration") or 6)
        camera = (shot.get("camera") or "").strip()
        scene = (shot.get("scene") or "").strip()
        action = (shot.get("action") or "").strip()
        emotion = (shot.get("emotion") or "自然").strip()

        img_idx = 1
        img_bindings: list[str] = []
        kf = shot.get("keyframe_image", "")
        if kf and os.path.exists(kf):
            img_bindings.append(f"首帧构图与场景严格以图片{img_idx}为基准")
            img_idx += 1

        char_notes: list[str] = []
        for cn in shot.get("characters", []):
            cobj = char_objs.get(cn, {})
            ri = cobj.get("ref_image", "")
            tag = (cobj.get("tag") or "").strip()
            app = sanitize_nonreal(cobj.get("appearance", ""))
            if ri and os.path.exists(ri):
                img_bindings.append(f"图片{img_idx}为角色{cn}" + (f"（{tag}）" if tag else ""))
                img_idx += 1
            elif app:
                char_notes.append(f"{cn}（{app[:56]}）")

        prev_tail = shot.get("prev_tail_image", "")
        if shot.get("use_prev_tail_frame") and prev_tail and os.path.exists(prev_tail):
            img_bindings.append(f"图片{img_idx}为上一镜尾帧参考，自然延续其场景光线、色调与人物站位")
            img_idx += 1

        dialogues = [d for d in shot.get("dialogues", []) if (d.get("text") or "").strip()]
        sound = (shot.get("sound") or "").strip()
        t_mid = min(2, max(1, dur // 3))
        if dialogues:
            dl_parts = []
            for d in dialogues:
                off = min(max(0.5, float(d.get("start_offset") or t_mid)), max(1.0, dur - 1.5))
                speaker = d["character"]
                voice_hint = (char_objs.get(speaker, {}).get("voice_hint") or "").strip()
                speaker_desc = f"{speaker}（{voice_hint}）" if voice_hint else speaker
                dl_parts.append(f"第{off:.1f}秒，{speaker_desc}以{emotion}语气自然说出：「{d['text'].strip()}」")
            timeline = (
                f"0-{t_mid}秒：{scene}，{camera or '平稳推进构图'}；"
                f"{t_mid}-{dur}秒：{action}；" + "；".join(dl_parts)
            )
            if sound:
                audio_note = f"音频要求：同步生成清晰自然的原生人声对白（口型自然贴合）与环境音效（{sound}）"
            else:
                audio_note = "音频要求：同步生成清晰自然的原生人声对白（口型自然贴合）与贴合场景的环境氛围音"
        else:
            timeline = f"0-{t_mid}秒：{scene}，{camera or '镜头平稳建立场景'}；{t_mid}-{dur}秒：{action}"
            if sound:
                audio_note = f"音频要求：同步生成贴合场景的自然环境音效（{sound}）"
            else:
                audio_note = "音频要求：同步生成贴合场景的自然环境音效与氛围声"

        style_head = art_anchor
        if style_anchor and style_anchor not in art_anchor:
            style_head = f"{art_anchor}，{style_anchor[:70]}" if art_anchor else style_anchor[:90]

        parts = [
            style_head,
            "，".join(img_bindings),
            "；".join(char_notes),
            timeline,
            audio_note,
            f"整体情绪氛围：{emotion}，画面稳定无闪烁变形，电影级光影质感",
        ]
        shot["prompt"] = "。".join(x for x in parts if x) + "。"
    return shots


def render_script_md(script_data: dict[str, Any]) -> str:
    lines = [
        f"# {script_data.get('title', '短剧')}",
        "",
        f"> 题材：{script_data.get('genre', '')} ｜ BGM风格：{script_data.get('bgm_style', '')}",
        f"> 梗概：{script_data.get('logline', '')}",
        f"> 主题：{script_data.get('theme', '')}",
        f"> 风格锚点：{script_data.get('style_anchor', '')}",
        "",
        "## 角色设定",
        "",
        "| 角色 | 定位 | 记忆点 | 音色 | 外观 |",
        "|---|---|---|---|---|",
    ]
    for c in script_data.get("characters", []):
        voice_desc = c.get("voice_hint") or c.get("voice_type", "")
        lines.append(
            f"| {c.get('name', '')} | {c.get('role', '')} | {c.get('tag', '')} | "
            f"{voice_desc} | {c.get('appearance', '')} |"
        )
    lines += ["", "## 分镜剧本", ""]
    for s in script_data.get("shots", []):
        lines += [
            f"### 镜头{int(s.get('index', 0)):02d} {s.get('title', '')}（{s.get('emotion', '')}）",
            f"- **场景**：{s.get('scene', '')}",
            f"- **角色**：{'、'.join(s.get('characters', []))}",
            f"- **动作**：{s.get('action', '')}",
        ]
        if s.get("transition_from_prev") and s.get("transition_from_prev") != "none":
            tail_note = "（传递上一镜尾帧）" if s.get("use_prev_tail_frame") else ""
            lines.append(f"- **衔接**：{s.get('transition_from_prev')}{tail_note}")
        if s.get("sound"):
            lines.append(f"- **音效**：{s.get('sound', '')}")
        for d in s.get("dialogues", []):
            lines.append(f"- **{d.get('character', '')}**（{d.get('start_offset', 2)}s）：{d.get('text', '')}")
        lines.append("")
    return "\n".join(lines)
