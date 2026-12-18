"""Offline regression cases for verify-share-meta.py. No fixture or browser is started."""
from contextlib import nullcontext, redirect_stdout
from copy import deepcopy
from email.message import Message
from io import StringIO
import json
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import Mock, patch


AUDIT = runpy.run_path(str(Path(__file__).with_name("verify-share-meta.py")))
ORIGIN = "https://swan.example.com"
DEFAULT = ORIGIN + "/assets/crystal-1152-Example_2.webp"
SPECIAL = ORIGIN + "/assets/poster.webp"


def card(path, title=None, image=DEFAULT):
    title = title or f"Listing {path}"
    url = ORIGIN + path
    return {
        "title": title, "titles": [title], "documentTitle": title, "titleTags": [title],
        "description": ["Public resource list"], "canonical": [url], "robots": [],
        "og:title": [title], "og:description": ["Public list"], "og:url": [url],
        "og:image": [image], "twitter:image": [image], "twitter:title": [title],
        "twitter:description": ["Public list"], "twitter:card": ["summary_large_image"],
        "hreflangs": [{"hreflang": "en", "href": ORIGIN + "/en" + path}],
    }


def page(path, status=200, invalid=False):
    head = card(path.split("?")[0])
    dom = deepcopy(head)
    for key in ("documentTitle", "titleTags"):
        del head[key]
    for key in ("title", "titles"):
        del dom[key]
    if invalid and status == 200:
        dom["robots"] = ["noindex,nofollow"]
    return {
        "path": path, "expected_status": 404 if invalid else 200, "expect_noindex": invalid,
        "server": {"head": head, "status": status, "x_robots_tag": "NOINDEX" if invalid and status == 200 else ""},
        "desktop": {"dom": dom, "status": status},
        "mobile": {"dom": deepcopy(dom), "status": status},
    }


def findings(*pages, transitions=(), unpublish=None):
    runtime = {"pages": pages, "spa_transitions": transitions, "unpublish_switch": unpublish}
    return AUDIT["collect_deviations"]({"runtime": runtime}, ORIGIN)


class InvalidPermalinks(unittest.TestCase):
    def setUp(self):
        self.base = page("/community")
        self.invalid = page("/community?author=missing", invalid=True)

    def test_header_and_html_are_independent_evidence(self):
        for header, meta in ((True, False), (False, True), (True, True), (False, False)):
            with self.subTest(header=header, meta=meta):
                server = self.invalid["server"]
                server["x_robots_tag"] = "NOINDEX, follow" if header else ""
                server["head"]["robots"] = ["noindex"] if meta else []
                comparison = AUDIT["build_page_comparison"](
                    server, None, self.invalid["desktop"]["dom"], None, self.invalid["mobile"]["dom"],
                )
                self.assertEqual(comparison["noindex_evidence"], {
                    "x_robots_tag": header, "raw_meta": meta, "desktop_meta": True, "mobile_meta": True,
                })
                observed = [f["category"] for f in findings(self.base, self.invalid)]
                self.assertEqual(observed, [] if header or meta else ["missing_expected_noindex"])

    def test_raw_header_values_and_tokens(self):
        for values, accepted in (
            (["googlebot: noindex"], False), (["notnoindex"], False),
            (["noindex-anything"], False), (["googlebot: noindex", "NOINDEX, follow"], True),
        ):
            with self.subTest(values=values):
                self.invalid["server"]["x_robots_tag_values"] = values
                self.assertEqual(AUDIT["_noindex_evidence"](self.invalid)["x_robots_tag"], accepted)

    def test_http_get_preserves_separate_response_headers(self):
        headers = Message()
        headers["Content-Type"] = "text/html"
        headers["X-Robots-Tag"] = "googlebot: index"
        headers["X-Robots-Tag"] = "noindex, follow"
        response = Mock(status=200, headers=headers)
        response.read.return_value = b"<html><head><title>Listing</title></head></html>"
        with patch("urllib.request.build_opener") as opener:
            opener.return_value.open.return_value = nullcontext(response)
            server = AUDIT["http_get"]("http://127.0.0.1", "/sites?project=missing")
        self.assertEqual(server["x_robots_tag_values"], ["googlebot: index", "noindex, follow"])
        self.assertEqual(server["head"]["robots"], [])
        self.invalid["server"] = server
        self.assertTrue(AUDIT["_noindex_evidence"](self.invalid)["x_robots_tag"])

    def test_either_browser_missing_noindex_fails(self):
        for screen in ("desktop", "mobile"):
            with self.subTest(screen=screen):
                broken = deepcopy(self.invalid)
                broken[screen]["dom"]["robots"] = ["index,follow"]
                problem, = findings(self.base, broken)
                self.assertEqual(problem["category"], "missing_expected_noindex")
                self.assertFalse(problem["details"]["noindex_evidence"][screen + "_meta"])

    def test_only_known_invalid_permalinks_accept_both_statuses(self):
        for path in ("/sites?project=missing", "/community?author=missing", "/ja/community?item=missing"):
            for status in (404, 200):
                with self.subTest(path=path, status=status):
                    self.assertEqual(findings(page(path.split("?")[0]), page(path, status, True)), [])
        for broken in (
            page("/components/missing", 200, True),
            page("/community?author=missing", 503, True),
            page("/community?author=valid", 404),
        ):
            self.assertIn("http_status_mismatch", {f["category"] for f in findings(self.base, broken)})
        self.invalid["mobile"]["status"] = 404
        self.assertEqual(findings(self.base, self.invalid)[0]["category"], "http_status_mismatch")

    def test_200_requires_public_summary_in_every_view(self):
        for screen in ("server", "desktop", "mobile"):
            title = "title" if screen == "server" else "documentTitle"
            for field in (title, "description", "og:title", "twitter:title", "twitter:description",
                          "canonical", "og:url", "og:image", "twitter:image", "hreflangs",
                          "og:image:alt", "twitter:image:alt"):
                with self.subTest(screen=screen, field=field):
                    broken = deepcopy(self.invalid)
                    view = broken[screen]["head" if screen == "server" else "dom"]
                    if field == title:
                        view[field] = "Previous detail"
                    else:
                        view[field] = [] if field == "hreflangs" else [SPECIAL]
                    problem, = findings(self.base, broken)
                    self.assertEqual(problem["category"], "invalid_fallback_summary")
        self.assertEqual(findings(self.invalid)[0]["category"], "invalid_fallback_summary")


class ClientNavigation(unittest.TestCase):
    def setUp(self):
        self.base = page("/community")
        self.before = card("/community?author=old", "Old author")
        self.after = card("/community")
        self.after["robots"] = ["noindex"]
        self.step = {
            "scenario": "author to missing author", "from": "/community?author=old",
            "to": "/community?author=missing", "expect_noindex_after": True,
            "before": self.before, "after": self.after,
        }

    def problems(self):
        return findings(self.base, transitions=[self.step])

    def test_shared_default_and_correct_listing_are_valid(self):
        self.assertEqual(self.problems(), [])
        self.after["robots"] = []
        self.assertIn("missing_noindex_after", self.problems()[0]["details"])

    def test_stale_titles_including_unchanged_document_title(self):
        for field, reason in (
            ("documentTitle", "stale_title"), ("titleTags", "stale_title"),
            ("og:title", "stale_og_title"), ("twitter:title", "stale_twitter_title"),
        ):
            with self.subTest(field=field):
                old = self.after[field]
                self.after[field] = self.before[field]
                self.assertIn(reason, self.problems()[0]["details"])
                self.after[field] = old

    def test_cross_tag_stale_images_and_urls_even_beside_correct_values(self):
        self.before["og:image"] = [SPECIAL]
        for field, stale in (
            ("og:image", SPECIAL), ("twitter:image", SPECIAL),
            ("canonical", self.before["canonical"][0]), ("og:url", self.before["canonical"][0]),
        ):
            with self.subTest(field=field):
                self.after[field].append(stale)
                self.assertIn("stale_" + field.replace(":", "_"), self.problems()[0]["details"])
                self.after[field].pop()

    def test_404_destination_must_not_keep_old_cover(self):
        self.before["twitter:image"] = [SPECIAL]
        self.after.clear()
        self.after.update(notFound=True, robots=["noindex"], documentTitle="Missing")
        self.assertEqual(self.problems(), [])
        self.after["og:image"] = [SPECIAL]
        self.assertIn("stale_og_image", self.problems()[0]["details"])

    def test_invalid_query_keeps_its_specific_diagnostic(self):
        self.after["canonical"] = [ORIGIN + self.step["to"]]
        problem, = self.problems()
        self.assertEqual(problem["details"]["invalid_target_canonical"], self.after["canonical"])

    def test_unpublished_404_cannot_retain_its_own_old_title(self):
        published = page("/components/switch")
        old = card("/components/switch", "Published switch")
        published["desktop"]["dom"] = old
        before = card("/components/glass-sign-in", "Glass sign in")
        after = {"notFound": True, "robots": ["noindex"], "documentTitle": old["documentTitle"]}
        switch = {"spa_from_glass_sign_in": {"before": before, "after": after}}
        problem, = findings(published, unpublish=switch)
        self.assertEqual(problem["details"]["stale_title"], [old["documentTitle"]])
        after["documentTitle"] = "Missing"
        self.assertEqual(findings(published, unpublish=switch), [])

    def test_unpublished_component_only_accepts_its_exact_listing(self):
        before = card("/components/glass-sign-in", "Glass sign in")
        after = card("/components")
        after.update(unlisted=True, robots=["noindex"])
        switch = {"spa_from_glass_sign_in": {"before": before, "after": after}}
        components = page("/components")
        self.assertEqual(findings(components, unpublish=switch), [])
        for path in ("/components/glass-sign-in", "/components/switch", "/components?old=1", "/sites"):
            with self.subTest(path=path):
                after["canonical"] = [ORIGIN + path]
                issue, = findings(components, unpublish=switch)
                self.assertIn("canonical", issue["details"]["invalid_fallback"])


class CommandLine(unittest.TestCase):
    def test_observation_strict_and_runtime_errors(self):
        main = AUDIT["main"]
        for strict, errors, expected in ((False, [], 0), (True, [], 2), (True, ["fixture failed"], 1)):
            with self.subTest(strict=strict, errors=errors):
                runtime = {"pages": [page("/community?author=missing", 500, True)],
                           "spa_transitions": [], "runtime_errors": errors}
                stdout = StringIO()
                args = ["verify-share-meta.py", "--json"] + (["--strict"] if strict else [])
                with patch.dict(main.__globals__, {
                    "fixture": lambda: nullcontext("http://127.0.0.1"),
                    "run_runtime_audit": lambda origin: runtime,
                }), patch.object(sys, "argv", args), redirect_stdout(stdout):
                    try:
                        main()
                    except SystemExit as exc:
                        code = exc.code
                    else:
                        code = 0
                self.assertEqual(code, expected)
                report = json.loads(stdout.getvalue())
                self.assertEqual(report["summary"]["strict_mode"], strict)
                self.assertEqual(report["summary"]["observed_deviations"], 1)
                self.assertEqual(report["summary"]["runtime_errors"], len(errors))


if __name__ == "__main__":
    unittest.main()
