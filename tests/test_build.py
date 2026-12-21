import unittest
from build import coords,normalize,merge_records,simplify,source_date
class Tests(unittest.TestCase):
    def setUp(self):
        self.base={"latitude":"40.72","longitude":"-73.99"}
    def test_coordinates(self):
        self.assertEqual(coords(self.base),(-73.99,40.72))
        self.assertIsNone(coords({"latitude":"NaN","longitude":"-73.99"}))
        self.assertIsNone(coords({"latitude":"41","longitude":"-73.99"}))
    def test_live_only(self):
        row={**self.base,"link_installation_status":"Live","planned_kiosk_type":"Link5G","link_site_id":"mn-01-x","street_address":"1 Main St"}
        self.assertFalse(normalize("s4kf-3yrf",row,"2026-04-02")["legacy"])
        self.assertIsNone(normalize("s4kf-3yrf",{**row,"link_installation_status":"Removed Pending Reinstall"},"2026-04-02"))
        self.assertIsNone(normalize("s4kf-3yrf",{**row,"planned_kiosk_type":"Public Payphones"},"2026-04-02"))
    def test_legacy_link_replaced(self):
        self.assertIsNone(normalize("yjub-udmw",{**self.base,"provider":"LinkNYC - Citybridge"},"2019-09-26"))
    def test_dedup_and_enrich(self):
        a=normalize("yjub-udmw",{**self.base,"provider":"SPECTRUM","objectid":"10","name":"Park"},"2019-09-26")
        b=normalize("npnk-wrj8",{**self.base,"provider":"Spectrum","oid":"9","ssid":"GuestWiFi","public_space_open_space_name":"Park"},"2019-07-30")
        merged=merge_records([a,b])
        self.assertEqual(len(merged),1)
        self.assertEqual(merged[0]["ssid"],"GuestWiFi")
        self.assertEqual(len(merged[0]["sources"]),2)
    def test_simplify(self):
        self.assertEqual(simplify([(0,0),(1,0),(2,0)],0.1),[(0,0),(2,0)])
    def test_date(self):
        self.assertEqual(source_date({"rowsUpdatedAt":0}),"Unknown")
if __name__=="__main__":unittest.main()
