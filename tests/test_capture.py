"""Verify capture retention and recovery locally using isolated copies of a real response."""
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location("poolreplay_collect",ROOT/"scripts/collect.py")
collector=importlib.util.module_from_spec(spec)
spec.loader.exec_module(collector)

class CaptureTests(unittest.TestCase):
    def setUp(self):
        scratch=tempfile.TemporaryDirectory();self.addCleanup(scratch.cleanup)
        root=Path(scratch.name)
        raw=root/"data/raw";raw.mkdir(parents=True)
        self.name="discovery-sol"
        self.record=json.loads((ROOT/"data/requests.json").read_bytes())[self.name]
        self.body=(ROOT/self.record["file"]).read_bytes()
        self.target=root/self.record["file"]
        self.manifest=root/"data/requests.json"
        self.state=root/".work/capture";self.state.mkdir(parents=True)
        self.journal=self.state/(self.name+".pending.json")
        patcher=patch.multiple(collector,ROOT=root,RAW=raw,MANIFEST=self.manifest)
        patcher.start();self.addCleanup(patcher.stop)
        network=patch.object(collector.subprocess,"check_output",side_effect=AssertionError("Unexpected network call"))
        network.start();self.addCleanup(network.stop)
    def read(self):
        return collector.get(self.name,"/networks/solana/tokens/"+collector.SOL+"/pools",page=1)
    def bind(self):
        self.target.write_bytes(self.body)
        self.manifest.write_text(json.dumps({self.name:self.record},sort_keys=True))
    def pending(self):
        self.journal.write_text(json.dumps({"receipt":self.record,"body":base64.b64encode(self.body).decode()}))
    def test_cache_keeps_original_time_after_file_copy(self):
        self.bind();before=self.manifest.read_bytes();os.utime(self.target,(0,0))
        self.assertEqual(self.read(),json.loads(self.body)["data"])
        self.assertEqual(self.manifest.read_bytes(),before)
    def test_changed_capture_bytes_fail_closed(self):
        self.bind();self.target.write_bytes(self.body+b" ")
        with self.assertRaisesRegex(ValueError,"Captured bytes changed"):self.read()
    def test_unbound_response_is_not_recaptured(self):
        self.target.write_bytes(self.body)
        with self.assertRaisesRegex(ValueError,"no acquisition receipt"):self.read()
    def test_verified_journal_recovers_before_or_after_body_rename(self):
        for existing in (False,True):
            with self.subTest(existing=existing):
                self.manifest.unlink(missing_ok=True);self.target.unlink(missing_ok=True);self.pending()
                if existing:self.target.write_bytes(self.body)
                self.read()
                self.assertEqual(self.record,json.loads(self.manifest.read_bytes())[self.name])
                self.assertEqual(hashlib.sha256(self.target.read_bytes()).hexdigest(),self.record["sha256"])
                self.assertFalse(self.journal.exists())
    def test_committed_capture_cleans_leftover_journal(self):
        self.bind();self.pending();self.read();self.assertFalse(self.journal.exists())
    def test_name_bound_to_distinct_query_rejected(self):
        self.bind()
        with self.assertRaisesRegex(ValueError,"another URL"):
            collector.get(self.name,"/networks/solana/tokens/"+collector.SOL+"/pools",page=2)

if __name__=="__main__":unittest.main()
