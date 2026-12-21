"""Model-free test for material disagreements on synthetic network turns."""
import ast
import re
import unittest
from pathlib import Path

source = Path(__file__).resolve().parents[1] / "voice.py"
tree = ast.parse(source.read_text(encoding="utf-8"))
names = {"network_anchors", "reconcile"}
parts = [n for n in tree.body if
         isinstance(n, ast.FunctionDef) and n.name in names or
         isinstance(n, ast.Assign) and any(
             isinstance(t, ast.Name) and t.id == "_NETWORK_ANCHORS" for t in n.targets)]
ns = {"re": re}
exec(compile(ast.Module(body=parts, type_ignores=[]), str(source), "exec"), ns)
reconcile = ns["reconcile"]


class ReconcileNetwork(unittest.TestCase):
    def test_confident_conflict(self):
        for primary, other in [
            ("ведь не открывается на компьютере", "сайт не открывается на компьютере"),
            ("на телефоне не работает через мобильный интернет", "на телефоне сайт работает через мобильный интернет"),
            ("сайт на компьютере не открывается через мобильный интернет",
             "сайт на компьютере не открывается через домашний интернет"),
            ("сайт на компьютере через домашнюю сеть открывается",
             "сайт на телефоне через домашнюю сеть открывается"),
            ("сайт не открывается а другие сайты открываются",
             "сайт открывается а другие сайты не открываются"),
        ]:
            with self.subTest(primary=primary, other=other):
                heard, uncertain = reconcile(primary, other, .98, False)
                self.assertIn(heard, (primary, other))
                self.assertTrue(uncertain)

    def test_agreement_and_no_second_model(self):
        phrase = "другие сайты открываются в домашней сети"
        self.assertEqual(reconcile(phrase, phrase, .98, False), (phrase, False))
        self.assertEqual(reconcile(phrase, None, .98, False), (phrase, False))
        self.assertEqual(reconcile(phrase, "другие сайты открываются в домашней сети вроде", .98, False)[1], False)


if __name__ == "__main__":
    unittest.main()

