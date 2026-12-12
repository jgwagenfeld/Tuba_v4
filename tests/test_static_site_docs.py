import json
import re
import tomllib
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
CONTENT = ROOT / "docs" / "content"


class TestStaticSiteDocs(unittest.TestCase):
    def test_canonical_markdown_is_the_only_public_docs_authority(self):
        self.assertFalse((ROOT / "docs" / "site").exists())
        self.assertFalse((ROOT / "docs" / "tuba-workflow.md").exists())
        self.assertFalse((ROOT / "docs" / "code_aster_installation.md").exists())
        self.assertFalse(
            (CONTENT / "assets" / "figures" / ("viewer_frames" + "_poster.png")).exists()
        )

    def test_current_docs_sources_have_no_legacy_public_source_links(self):
        forbidden = (
            "docs" + "/site",
            "docs" + "/tuba-workflow",
            "docs" + "/code_aster_installation",
            "viewer_frames" + "_poster",
            "commands" + ".html",
            "workflow" + ".html",
        )
        offenders = {}
        for root in (CONTENT,):
            for path in sorted(candidate for candidate in root.rglob("*") if candidate.is_file()):
                try:
                    text = path.read_text(encoding="utf-8")
                except UnicodeDecodeError:
                    continue
                matches = [token for token in forbidden if token in text]
                if matches:
                    offenders[str(path.relative_to(ROOT))] = matches

        for path in sorted((ROOT / "notebooks").glob("*.ipynb")):
            notebook = json.loads(path.read_text(encoding="utf-8"))
            source = "".join(
                line
                for cell in notebook.get("cells", [])
                for line in cell.get("source", [])
            )
            matches = [token for token in forbidden if token in source]
            if matches:
                offenders[str(path.relative_to(ROOT))] = matches

        self.assertEqual({}, offenders)

    def test_reference_and_current_architecture_pages_are_canonical(self):
        required = {
            "reference/index.md": ["Generated public API", "`tuba.Model`", "`TubaModel`"],
            "architecture/index.md": [
                "Tuba model",
                "Code_Aster",
                "Artifact import",
                "PyVista quick-look",
                "Reviewable web scene",
            ],
            "architecture/visualization.md": [
                "exactly two visualization paths",
                "Review",
                "Model",
                "Results",
                "Issues",
                "Diagnostics",
                "Compliance",
                "physical deformation",
                "visual deformation",
                "true clipping",
            ],
        }

        for relative_path, phrases in required.items():
            text = (CONTENT / relative_path).read_text(encoding="utf-8")
            for phrase in phrases:
                self.assertIn(phrase.casefold(), text.casefold(), relative_path)

        design = (ROOT / "docs" / "architecture" / "visualization-layer-structure-design.md").read_text(
            encoding="utf-8"
        )
        self.assertIn("**Status:** Implemented; retained as a design record", design)
        self.assertIn("../content/architecture/visualization.md", design)

    def test_canonical_manual_pages_own_the_public_topics(self):
        required = {
            "setup.md": ["conda env create -f environment.yml", "code_aster_doctor", "Solve and display your first model"],
            "tutorial.md": ["Build and solve a first pipe", "Expected files", "Completion criteria"],
            "modeling.md": ["Cross-sections", "Local coordinate systems", "Schemas and serialized models", "How errors work"],
            "workflow.md": ["model.pipe", "export_analysis_study", "write_scene_bundle"],
            "autorouting.md": ["# Autorouting", "SolverAcceptanceCriteria", "Current limitations"],
            "piping-search.md": ["# Retained piping search", "Recorded search film", "Code_Aster"],
            "process-networks.md": ["pandapipes", "Open the authored project in Studio", "Run hydraulics"],
            "examples.md": ["Local examples", "Code_Aster results", "Autorouting example outputs"],
            "developer.md": ["Module map", "Solver file map", "How to extend autorouting", "CONTRIBUTING.md"],
        }

        for name, phrases in required.items():
            text = (CONTENT / name).read_text(encoding="utf-8")
            for phrase in phrases:
                self.assertIn(phrase, text, name)

        config = tomllib.loads((ROOT / "zensical.toml").read_text(encoding="utf-8"))

        def destinations(items):
            for item in items:
                for value in item.values():
                    if isinstance(value, list):
                        yield from destinations(value)
                    else:
                        yield value

        linked = set(destinations(config["project"]["nav"]))
        for page in CONTENT.glob("*.md"):
            self.assertIn(page.name, linked, f"manual page {page.name!r} is missing from navigation")

    def test_setup_uses_the_documented_development_checkout(self):
        text = (CONTENT / "setup.md").read_text(encoding="utf-8")

        self.assertIn(
            "git clone --branch main --depth 1 https://github.com/jgwagenfeld/Tuba_v4.git",
            text,
        )
        self.assertIn("conda activate tuba", text)
        self.assertIn("sudo apt-get install -y libglu1-mesa libxft2 libgomp1", text)
        self.assertIn(".\\.venv\\Scripts\\jupyter.exe lab", text)
        self.assertNotIn("your-tuba-v4-repo-url", text)
        self.assertNotIn("pip install -e", text)

    def test_zensical_build_uses_canonical_markdown_and_docs_only_dependencies(self):
        config = tomllib.loads((ROOT / "zensical.toml").read_text(encoding="utf-8"))
        project = config["project"]
        self.assertEqual("docs/content", project["docs_dir"])
        self.assertEqual(".build/zensical-site", project["site_dir"])
        self.assertFalse(project["use_directory_urls"])
        self.assertTrue(project["validation"]["invalid_links"])
        self.assertTrue(project["validation"]["invalid_link_anchors"])

        package = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
        docs_dependencies = package["dependency-groups"]["docs"]
        self.assertIn("zensical==0.0.51", docs_dependencies)
        self.assertIn("mkdocstrings[python]>=1.0", docs_dependencies)

        runtime_dependencies = package["project"]["dependencies"]
        optional_dependencies = [
            dependency
            for dependencies in package["project"]["optional-dependencies"].values()
            for dependency in dependencies
        ]
        for dependency in runtime_dependencies + optional_dependencies:
            self.assertNotIn("zensical", dependency.lower())
            self.assertNotIn("mkdocstrings", dependency.lower())

        self.assertTrue((ROOT / "docs" / "content" / "index.md").is_file())

    def test_docs_do_not_overclaim_autorouting_or_export_only_files(self):
        tutorial = (CONTENT / "tutorial.md").read_text(encoding="utf-8")
        autorouting = (CONTENT / "autorouting.md").read_text(encoding="utf-8")

        self.assertIn("exported study files are a handoff", tutorial)
        self.assertIn("exported `.comm`, `.mail`, and `.export` files are handoff artifacts", autorouting)
        self.assertIn("The current generator emits U-loop candidates only", autorouting)

    def test_docs_name_the_cut_view_the_viewer_ships(self):
        # The rail's "Section box" tool is gone; Display -> Cut view replaced it,
        # and it does hide objects wholly outside the box.
        for page in ("tutorial.md", "architecture/visualization.md"):
            text = (CONTENT / page).read_text(encoding="utf-8")
            self.assertNotIn("Section box", text, page)
            self.assertIn("Cut view", text, page)
            self.assertIn("wholly outside", text, page)

    def test_pages_use_real_figures_not_sketches(self):
        # Each concept page must reference the real rendered figures (committed
        # under assets/figures/) and must not fall back to Mermaid or CSS sketches.
        required_figures = {
            "tutorial.md": ["tutorial_model.png"],
            "modeling.md": [
                "element_triad.png", "placement_frame.png", "builder_route.png",
                "sections.svg", "bend_detail.svg", "supports.png",
            ],
            "workflow.md": ["tutorial_model.png"],
            "autorouting.md": ["route_candidates.png"],
        }
        forbidden = [
            'class="mermaid"', "diagrams.js", "axis-sketch", "section-gallery",
            "routing-sketch", "artifact-lifecycle", "module-map", "process-map",
        ]
        figures_dir = CONTENT / "assets" / "figures"
        for page, figs in required_figures.items():
            text = (CONTENT / page).read_text(encoding="utf-8")
            for token in forbidden:
                self.assertNotIn(token, text, f"{page} still contains {token!r}")
            for fig in figs:
                self.assertIn(f"figures/{fig}", text, f"{page} missing {fig}")
                self.assertTrue((figures_dir / fig).exists(), f"missing figure file {fig}")

        # the stylized 3D sections render is retired in favour of the drawing
        self.assertFalse((figures_dir / "sections.png").exists(),
                         "sections.png should be replaced by sections.svg")
        self.assertNotIn("sections.png", (CONTENT / "modeling.md").read_text(encoding="utf-8"))

    def test_readme_and_home_lead_into_the_review_gallery(self):
        """First contact is the browser, so both front pages show the gallery.

        The featured learning path has thumbnails linking into each review.
        The full catalog remains reachable through the gallery and Examples.
        Derive the learning path from the registry so its cards cannot drift.
        """
        from scripts.official_gallery import OFFICIAL_GALLERIES

        figure = CONTENT / "assets" / "figures" / "code_aster_review.png"
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        home = (CONTENT / "index.md").read_text(encoding="utf-8")

        self.assertTrue(figure.is_file())
        self.assertIn("docs/content/assets/figures/code_aster_review.png", readme)
        self.assertIn("assets/figures/code_aster_review.png", home)
        bundle_links = r"viewer/\?bundle=([a-z0-9_-]+)"
        self.assertEqual(
            set(re.findall(bundle_links, readme)),
            set(re.findall(bundle_links, home)),
            "README and documentation home must feature the same reviews",
        )
        for page, text in (("README.md", readme), ("index.md", home)):
            self.assertIn("Tuba_v4/viewer/", text, f"{page} must link the review gallery")
            for gallery in OFFICIAL_GALLERIES:
                if "pages" not in gallery.audiences or gallery.featured_order is None:
                    continue
                self.assertIn(f"viewer/?bundle={gallery.id}", text, f"{page} does not link {gallery.id!r}")
                self.assertIn(f"viewer/{gallery.thumbnail}", text, f"{page} does not show {gallery.id!r}")

    def test_readme_stays_short_enough_to_read(self):
        """It reached 377 lines and buried the product under its own features."""
        readme = (ROOT / "README.md").read_text(encoding="utf-8").splitlines()

        self.assertLessEqual(
            len(readme), 140, "README is drifting back into a documentation dump"
        )
        self.assertNotIn(
            "## Documentation Map",
            "\n".join(readme),
            "the docs site navigation is the documentation map",
        )

    def test_examples_page_lists_every_published_review_bundle(self):
        """Every published gallery must be reachable from the examples page.

        Hardcoding the id list here let two galleries ship undocumented, so the
        expectation is derived from the registry instead.
        """
        from scripts.official_gallery import OFFICIAL_GALLERIES

        text = (CONTENT / "examples.md").read_text(encoding="utf-8")

        for gallery in OFFICIAL_GALLERIES:
            if "pages" not in gallery.audiences:
                continue
            self.assertIn(
                f"bundle={gallery.id}",
                text,
                f"docs/content/examples.md does not link the {gallery.id!r} gallery",
            )
            # The link alone is not enough. The registry is what the gallery
            # cards render, so a page edited without it leaves the card saying
            # something else -- which is how a card came to describe "the same
            # tee" as another gallery that had since been unpublished.
            # Docs use example titles as headings; card subtitles are separate.
            for field in ("title", "summary"):
                self.assertIn(
                    getattr(gallery, field),
                    text,
                    f"examples.md {field} for {gallery.id!r} has drifted from the registry",
                )

    def test_viewer_e2e_catalog_expectation_matches_the_gallery_registry(self):
        """The e2e card assertion is a hand-maintained mirror of the registry.

        It silently fell one gallery behind once already; this keeps the drift
        visible in the Python suite rather than only in a browser run.
        """
        from scripts.official_gallery import OFFICIAL_GALLERIES

        smoke = (ROOT / "viewer" / "scripts" / "e2e-smoke.mjs").read_text(encoding="utf-8")
        # Scope to the card assertion itself. Splitting on "pages-catalog"
        # alone keeps the rest of the file, whose later scenarios contain
        # bundle literals of their own and would pad the parsed list.
        catalog = smoke.split('"pages-catalog"', 1)[1]
        block = catalog.split("await cards.evaluateAll", 1)[1].split("]", 1)[0]
        listed = re.findall(r'^\s+"([^"]+)",?$', block, re.MULTILINE)
        expected = [gallery.id for gallery in OFFICIAL_GALLERIES if "pages" in gallery.audiences]

        # Full equality, not a prefix: a stale extra entry is drift too.
        self.assertEqual(listed, expected)

        # The same scenario mirrors one card's element chips. That list drifted
        # behind the registry while only the ids above were guarded here, so
        # pin it to the registry too.
        chips = catalog.split("data-gallery-elements", 1)[1].split("[", 1)[1].split("]", 1)[0]
        card = next(g for g in OFFICIAL_GALLERIES if g.id == "support-rack-review")
        self.assertEqual(re.findall(r'"([^"]+)"', chips), list(card.elements))

    def test_gitignore_covers_every_generated_viewer_bundle(self):
        """A gallery built into viewer/public/ must not become a committable diff."""
        from scripts.official_gallery import OFFICIAL_GALLERIES

        ignored = (ROOT / ".gitignore").read_text(encoding="utf-8")

        for gallery in OFFICIAL_GALLERIES:
            self.assertIn(
                f"/viewer/public/{gallery.id}/",
                ignored,
                f".gitignore does not cover generated bundle {gallery.id!r}",
            )

    def test_frame_and_result_pages_embed_the_viewer(self):
        embeds = {
            "modeling.md": "imported_component_mixed_demo",
            "tutorial.md": "code-aster-review",
            "examples.md": "code-aster-review",
        }
        for page, bundle in embeds.items():
            text = (CONTENT / page).read_text(encoding="utf-8")
            self.assertIn(f"bundle={bundle}", text, f"{page} missing viewer embed")

    def test_modeling_docs_explain_core_beginner_concepts(self):
        text = (CONTENT / "modeling.md").read_text(encoding="utf-8")

        required_phrases = [
            "`OD` is outside diameter",
            "`WT` is wall thickness",
            "`axis` is local Z",
            "`ref_direction` is projected to local X",
            "MODEL_SCHEMA_V4",
            "SchemaValidationError",
            "ModelValidationError",
            "Pipe section ... WT is too large for OD",
            "Code_Aster study",
            "Import the result artifacts before plotting",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, text)

    def test_modeling_serialization_sample_matches_the_live_schema(self):
        from tuba.schema import validate_model_dict

        text = (CONTENT / "modeling.md").read_text(encoding="utf-8")
        sample = re.search(r"## Schemas and serialized models.*?```json\n(.*?)\n```", text, re.S)
        self.assertIsNotNone(sample)
        validate_model_dict(json.loads(sample.group(1)))

    def test_every_content_page_is_reachable_from_navigation(self):
        config = tomllib.loads((ROOT / "zensical.toml").read_text(encoding="utf-8"))

        def destinations(items):
            for item in items:
                for value in item.values():
                    if isinstance(value, list):
                        yield from destinations(value)
                    else:
                        yield value

        nav_pages = set(destinations(config["project"]["nav"]))
        disk_pages = {page.relative_to(CONTENT).as_posix() for page in CONTENT.rglob("*.md")}
        self.assertEqual(
            set(),
            disk_pages - nav_pages,
            f"orphaned docs/content pages missing from zensical.toml nav: {sorted(disk_pages - nav_pages)}",
        )
        self.assertEqual(
            set(),
            nav_pages - disk_pages,
            f"zensical.toml nav points to missing pages: {sorted(nav_pages - disk_pages)}",
        )

    def test_cli_mcp_reference_documents_every_registered_mcp_tool(self):
        import ast

        tree = ast.parse((ROOT / "tuba" / "mcp" / "server.py").read_text(encoding="utf-8"))
        registered_tools = sorted(
            node.name
            for node in tree.body
            if isinstance(node, ast.FunctionDef)
            and any("_tool" in ast.unparse(dec) or "mcp.tool" in ast.unparse(dec) for dec in node.decorator_list)
        )
        self.assertTrue(registered_tools, "expected registered MCP tools in tuba/mcp/server.py")

        reference = (CONTENT / "reference" / "cli-mcp.md").read_text(encoding="utf-8")
        missing = [tool for tool in registered_tools if f"`{tool}`" not in reference]
        self.assertEqual(
            [],
            missing,
            f"docs/content/reference/cli-mcp.md is missing registered MCP tools: {missing}",
        )


if __name__ == "__main__":
    unittest.main()
