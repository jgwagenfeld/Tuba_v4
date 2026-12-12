import importlib.util
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
GEN = REPO / "scripts" / "docs" / "generate_figures.py"
EXPECTED_DIAGRAM_SVGS = (
    "isometry_sheet.svg",
    "process_pid.svg",
    "profile_displacement_profile.svg",
    "profile_tip_response.svg",
    "attached_support_modes.svg",
    "project_package_anatomy.svg",
    "search_loop.svg",
    "architecture_layers.svg",
)


def _load_generator():
    spec = importlib.util.spec_from_file_location("generate_figures", GEN)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class TestDocsFigures(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.gen = _load_generator()

    def test_every_registered_figure_is_a_valid_committed_scene(self):
        # Photographing needs Node and a browser, so the suite checks what the
        # photograph is of: a valid, non-empty viewer scene, committed as a PNG
        # where the pages look for it.
        for name, build in self.gen.FIGURES.items():
            with self.subTest(figure=name):
                scene = build()
                scene.validate()
                self.assertTrue(scene.objects, f"{name}: the scene is empty")
                self.assertTrue((self.gen.FIG_DIR / f"{name}.png").is_file(), f"{name}: no committed figure")

    def test_every_generated_diagram_svg_is_valid_committed_xml(self):
        for filename in EXPECTED_DIAGRAM_SVGS:
            with self.subTest(diagram=filename):
                svg = self.gen.FIG_DIR / filename
                self.assertTrue(svg.is_file(), f"{filename}: missing committed SVG diagram")
                self.assertGreater(svg.stat().st_size, 0, f"{filename}: empty SVG diagram")
                root = ET.fromstring(svg.read_text(encoding="utf-8"))
                self.assertTrue(root.tag.endswith("svg"), f"{filename}: root tag is {root.tag!r}, expected svg")


if __name__ == "__main__":
    unittest.main()
