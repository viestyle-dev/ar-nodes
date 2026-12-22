"""The Python side of the plugin: an empty register_nodes and the static files the engine serves."""

import inspect

import ar_nodes

PARTS = [
    "origin.js", "origin-space.js", "origin-math.js", "origin-image.js", "origin-image-math.js",
    "origin-xr.js", "origin-fuse.js", "origin-kf.js", "motion.js", "record.js", "gauge.js", "outline.js",
]


class Registry:
    """Stands for the engine's registry: remembers what it is asked to register."""

    def __init__(self) -> None:
        self.nodes: list[str] = []

    def register_node(self, name: str, factory: object) -> None:
        self.nodes.append(name)


def test_register_nodes_registers_nothing() -> None:
    registry = Registry()
    ar_nodes.register_nodes(registry)  # pyright: ignore[reportArgumentType] -- a stand-in with the one method the engine's registry is used for
    assert registry.nodes == []
    assert list(inspect.signature(ar_nodes.register_nodes).parameters) == ["registry"]


def test_static_has_the_parts_and_mindar() -> None:
    for name in PARTS:
        assert (ar_nodes.STATIC_DIR / name).is_file(), name
    mindar = ar_nodes.STATIC_DIR / "vendor" / "mind-ar-1.2.5"
    assert (mindar / "mindar-image.prod.js").is_file()
    assert "MIT" in (mindar / "LICENSE").read_text()


def test_no_part_imports_three_or_another_plugin() -> None:
    for name in PARTS:
        src = (ar_nodes.STATIC_DIR / name).read_text()
        for line in src.splitlines():
            if line.startswith("import "):
                assert "from './" in line, f"{name}: {line}"
