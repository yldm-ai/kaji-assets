import unittest

from embed_guides import embed, read_glb, write_glb


class EmbedGuides(unittest.TestCase):
    def setUp(self):
        self.doc = {
            "asset": {"version": "2.0"},
            "buffers": [{"byteLength": 20}],
            "bufferViews": [{"buffer": 0, "byteLength": 6}, {"buffer": 0, "byteOffset": 8, "byteLength": 3}, {"buffer": 0, "byteOffset": 12, "byteLength": 8}],
            "images": [{"name": "guide-ken", "bufferView": 1, "mimeType": "image/jpeg"}],
        }
        self.data = write_glb(self.doc, b"abcdef\0\0old\0geometry")

    def test_replaces_only_the_image(self):
        doc, binary = read_glb(embed(self.data, {"guide-ken": b"a longer image"}))
        parts = [binary[v["byteOffset"] : v["byteOffset"] + v["byteLength"]] for v in doc["bufferViews"]]
        self.assertEqual(parts, [b"abcdef", b"a longer image", b"geometry"])
        self.assertEqual(doc["buffers"][0]["byteLength"], len(binary))
        self.assertTrue(all(v["byteOffset"] % 4 == 0 for v in doc["bufferViews"]))

    def test_leaves_other_models_alone(self):
        self.assertIsNone(embed(self.data, {"guide-luna": b"x"}))


if __name__ == "__main__":
    unittest.main()
