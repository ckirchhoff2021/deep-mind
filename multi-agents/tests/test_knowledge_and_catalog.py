"""Tests for External Knowledge Base (HTML/MD cleaning & search) and Unified Capabilities Catalog."""

from __future__ import annotations

from pathlib import Path

import yaml

from multi_agents.config import AppSettings
from multi_agents.knowledge import KnowledgeBaseManager, extract_clean_text
from multi_agents.models import CreateKnowledgeBaseRequest
from multi_agents.persistence import SQLiteSessionStore
from multi_agents.skills import ExternalSourceManager, SkillRegistry
from multi_agents.skills.catalog import CapabilitiesCatalogManager


def test_html_clean_extraction_strips_styles_scripts_and_svg(tmp_path: Path):
    html_file = tmp_path / "report.html"
    html_file.write_text(
        """<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <title>Agent Harness 深度调研</title>
  <style>body { color: #111; } .secret-css-token { display: none; }</style>
</head>
<body>
  <h1>核心架构结论</h1>
  <svg><text>SVG_NOISE_PATH_123</text></svg>
  <p>多 Agent 协作必须采用独立沙箱与实证交叉验证闭环。</p>
  <script>const JS_NOISE_999 = true;</script>
</body>
</html>""",
        encoding="utf-8",
    )
    title, headings, text = extract_clean_text(html_file)
    assert title == "Agent Harness 深度调研"
    assert "核心架构结论" in headings
    assert "独立沙箱与实证交叉验证闭环" in text
    assert "secret-css-token" not in text
    assert "SVG_NOISE_PATH_123" not in text
    assert "JS_NOISE_999" not in text


def test_knowledge_base_search_read_and_unified_catalog_file(tmp_path: Path):
    kb_dir = tmp_path / "my_deep_research"
    (kb_dir / "docs").mkdir(parents=True)
    (kb_dir / "docs" / "FastInference.html").write_text(
        "<html><head><title>大模型推理加速调研</title></head>"
        "<body><h1>KV-Cache 量化</h1><p>PagedAttention 与投机解码可显著降低延迟。</p></body></html>",
        encoding="utf-8",
    )
    (kb_dir / "docs" / "notes.md").write_text(
        "# 架构笔记\n\n介绍幂等重试与断路器模式。\n",
        encoding="utf-8",
    )

    proj = tmp_path / "proj"
    (proj / "skills" / "demo-skill").mkdir(parents=True)
    (proj / "skills" / "demo-skill" / "SKILL.md").write_text(
        "---\nname: Demo Skill\ndescription: A demo skill\n---\n\n# Demo\n",
        encoding="utf-8",
    )

    settings = AppSettings(
        project_root=proj,
        research_cli_root=tmp_path / "no_rc",
        deep_research_root=kb_dir,
        data_dir=tmp_path / "data",
    )
    store = SQLiteSessionStore(settings.sqlite_db_path, settings.sessions_dir)
    skill_reg = SkillRegistry(settings, store)
    ext_mgr = ExternalSourceManager(settings, store, skill_reg)
    kb_mgr = KnowledgeBaseManager(settings, store)
    cat_mgr = CapabilitiesCatalogManager(settings, skill_reg, ext_mgr, kb_mgr)

    # Default deep_research KB auto-mounted (HTML-only filtering skips non-HTML meta files)
    kbs = kb_mgr.list_kbs()
    assert len(kbs) == 1
    assert kbs[0].id == "deep_research"
    assert kbs[0].doc_count == 1
    assert kb_mgr.get_raw_doc_path("deep_research", "docs/FastInference.html").name == "FastInference.html"

    hits = kb_mgr.search("投机解码 KV-Cache")
    assert len(hits) >= 1
    assert hits[0]["rel_path"] == "docs/FastInference.html"

    doc = kb_mgr.read_doc("deep_research", "docs/FastInference.html", offset=0, max_chars=2000)
    assert "PagedAttention" in doc["content"]

    # Add a second custom KB
    kb2_dir = tmp_path / "extra_kb"
    kb2_dir.mkdir()
    (kb2_dir / "guide.md").write_text("# 安全规范\n\n禁止硬编码密钥。\n", encoding="utf-8")
    kb2 = kb_mgr.add_kb(CreateKnowledgeBaseRequest(name="安全知识库", location=str(kb2_dir)))
    assert kb2.doc_count == 1

    # Sync unified capabilities catalog YAML file
    cat_mgr.sync_file()
    assert settings.capabilities_catalog_file.exists()
    loaded = yaml.safe_load(settings.capabilities_catalog_file.read_text(encoding="utf-8"))
    assert loaded["summary"]["skills_count"] == 1
    assert loaded["summary"]["knowledge_bases_count"] == 2
    assert any(t["name"] == "kb_search" for t in loaded["builtin_tools"])
    assert any(t["name"] == "project_grep" for t in loaded["builtin_tools"])
    assert any(kb["id"] == "deep_research" for kb in loaded["knowledge_bases"])
    store.close()
