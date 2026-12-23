"""Small offline tests only; no real downloads, workers or model bytes."""
import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

spec=importlib.util.spec_from_file_location("restore_lab",Path(__file__).with_name("restore_lab.py"))
restore=importlib.util.module_from_spec(spec)
spec.loader.exec_module(restore)

class RestorationTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name).resolve()
        self.lab=self.root/"LiniaLab"
    def tearDown(self):
        self.temp.cleanup()
    def test_inventory_read_only(self):
        with patch.object(restore,"download",side_effect=AssertionError("network forbidden")):
            r=restore.diagnostic(self.lab)
        self.assertFalse(self.lab.exists())
        self.assertTrue(all(not row["paths_present"] for row in r["groups"].values()))
        self.assertTrue(all(x["status"]=="missing" for x in r["files"]))
        self.assertIn("ASR Vosk (Windows)",r["groups"])
    def test_dry_run_does_not_create_directory_or_download(self):
        out=io.StringIO()
        with patch("sys.argv",["restore_lab.py","--lab",str(self.lab),"--fetch","qwen15"]),patch.object(restore,"download",side_effect=AssertionError("network forbidden")),contextlib.redirect_stdout(out):
            restore.main()
        self.assertTrue(json.loads(out.getvalue())["dry_run"])
        self.assertFalse(self.lab.exists())
    def test_known_bad_size_is_not_present(self):
        p=self.lab/"t-one"/"tokens.txt"
        p.parent.mkdir(parents=True)
        p.write_bytes(b"abc")
        r=restore.inspect_file(self.lab,"t-one/tokens.txt",restore.inventory_sizes())
        self.assertEqual(r["status"],"wrong-size")
        p.write_bytes(bytes(202))
        r=restore.inspect_file(self.lab,"t-one/tokens.txt",restore.inventory_sizes())
        self.assertEqual(r["status"],"size-match-not-hash")
    def test_archive_path_traversal_and_unsafe_names(self):
        for name in ("../escape","/absolute","safe/../escape","safe/COM1.txt","safe/file:stream","./bad", "a"+chr(92)+"b"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                restore.path_parts(name)
        archive=self.root/"bad.zip"
        with zipfile.ZipFile(archive,"w") as z:
            z.writestr("../escaped.txt","bad")
        out=self.root/"unpack"
        out.mkdir()
        with self.assertRaises(ValueError):restore.unzip_safe(archive,out,100)
        self.assertFalse((self.root/"escaped.txt").exists())
    def test_archive_duplicate_case_and_limit(self):
        p=self.root/"case.zip"
        with zipfile.ZipFile(p,"w") as z:
            z.writestr("a/A.txt","x")
            z.writestr("a/a.txt","y")
        with self.assertRaises(ValueError):restore.unzip_safe(p,self.root/"out",50)
        p=self.root/"limit.zip"
        with zipfile.ZipFile(p,"w") as z:z.writestr("a.txt", "abcdefghij")
        with self.assertRaises(ValueError):restore.unzip_safe(p,self.root/"out2",9)
    def test_size_only_requires_confirmed_flag(self):
        with patch.object(restore,"download",side_effect=AssertionError("network forbidden")):
            with self.assertRaises(ValueError):restore.restore_one(self.lab,"vosk22")
        self.assertFalse(self.lab.exists())
    def test_no_overwrite_even_with_flag(self):
        p=self.lab/restore.SOURCES["qwen15"]["dest"]
        p.parent.mkdir(parents=True)
        p.write_bytes(b"original")
        with patch.object(restore,"download",side_effect=AssertionError("network forbidden")):
            with self.assertRaises(FileExistsError):restore.restore_one(self.lab,"qwen15")
        self.assertEqual(p.read_bytes(),b"original")
    def test_mocked_small_restore_no_network(self):
        body=b"tiny test bytes"
        source=dict(url="https://huggingface.co/example",sha=hashlib.sha256(body).hexdigest(),
                    bytes=len(body),max_bytes=len(body),dest="qwen-local/tiny.gguf",type="file")
        def fake_download(s,dst):
            dst.write_bytes(body)
            return len(body),s["sha"]
        with patch.dict(restore.SOURCES,{"fixture":source}),patch.object(restore,"download",fake_download):
            r=restore.restore_one(self.lab,"fixture")
        self.assertEqual(r["verification"],"publisher-sha256")
        self.assertEqual((self.lab/source["dest"]).read_bytes(),body)
    def test_unapproved_hosts(self):
        for u in ("http://github.com/x", "https://github.com.evil.example/a",
                  "https://user:pass@github.com/x","https://github.com:8080/a"):
            with self.subTest(url=u),self.assertRaises(ValueError):restore.validate_url(u)
        restore.validate_url(restore.SOURCES["qwen15"]["url"])
    def test_lab_must_be_named_and_absolute(self):
        for p in (Path("LiniaLab"), self.root/"not-a-lab"):
            with self.assertRaises(ValueError):restore.checked_lab(p)
        self.assertEqual(restore.checked_lab(self.lab),self.lab)

if __name__=="__main__":
    unittest.main()
