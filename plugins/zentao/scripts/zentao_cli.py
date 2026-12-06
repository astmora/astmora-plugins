#!/usr/bin/env python3
"""Zero-dependency ZenTao REST API v1 CLI for Astmora zentao plugin.

Reads connection parameters from (highest priority first):
1. Explicit CLI flags (--url, --username, --api-version)
2. Astmora Vault injected env vars (ASTMORA_CRED_PLUGIN_ZENTAO_*, ASTMORA_PLUGIN_ZENTAO_*)
3. Standard env vars (ZENTAO_URL, ZENTAO_ACCOUNT/ZENTAO_USERNAME, ZENTAO_PASSWORD, ZENTAO_TOKEN)
4. Optional fallback config file ~/.zentao/config.json (never echoed to stdout/stderr)
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any


TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"[ \t\r\f\v]+")
NL_RE = re.compile(r"\n{3,}")


def strip_html(text: Any) -> str:
    if text is None:
        return ""
    if not isinstance(text, str):
        return str(text)
    s = re.sub(r"(?i)<br\s*/?>", "\n", text)
    s = re.sub(r"(?i)</(p|div|li|tr|h[1-6])>", "\n", s)
    s = TAG_RE.sub("", s)
    s = html.unescape(s)
    lines = [WS_RE.sub(" ", line).strip() for line in s.splitlines()]
    cleaned = "\n".join(lines).strip()
    return NL_RE.sub("\n\n", cleaned)


def user_label(val: Any) -> str:
    if isinstance(val, dict):
        acc = str(val.get("account") or "").strip()
        real = str(val.get("realname") or "").strip()
        if real and acc and real != acc:
            return f"{real} ({acc})"
        return real or acc
    return str(val or "").strip()


def user_account(val: Any) -> str:
    if isinstance(val, dict):
        return str(val.get("account") or "").strip()
    return str(val or "").strip()


def load_fallback_file() -> dict[str, Any]:
    path = Path.home() / ".zentao" / "config.json"
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def first_non_empty(*vals: Any) -> str:
    for v in vals:
        if isinstance(v, str) and v.strip():
            return v.strip()
    return ""


def resolve_config(args: argparse.Namespace) -> dict[str, str]:
    env = os.environ
    url = first_non_empty(
        getattr(args, "url", ""),
        env.get("ASTMORA_CRED_PLUGIN_ZENTAO_URL"),
        env.get("ASTMORA_PLUGIN_ZENTAO_URL"),
        env.get("ZENTAO_URL"),
    )
    username = first_non_empty(
        getattr(args, "username", ""),
        env.get("ASTMORA_CRED_PLUGIN_ZENTAO_USERNAME"),
        env.get("ASTMORA_PLUGIN_ZENTAO_USERNAME"),
        env.get("ZENTAO_ACCOUNT"),
        env.get("ZENTAO_USERNAME"),
    )
    password = first_non_empty(
        env.get("ASTMORA_CRED_PLUGIN_ZENTAO_PASSWORD"),
        env.get("ASTMORA_PLUGIN_ZENTAO_PASSWORD"),
        env.get("ZENTAO_PASSWORD"),
    )
    token = first_non_empty(
        env.get("ASTMORA_CRED_PLUGIN_ZENTAO_TOKEN"),
        env.get("ASTMORA_PLUGIN_ZENTAO_TOKEN"),
        env.get("ZENTAO_TOKEN"),
    )
    api_version = first_non_empty(
        getattr(args, "api_version", ""),
        env.get("ASTMORA_CRED_PLUGIN_ZENTAO_API_VERSION"),
        env.get("ASTMORA_PLUGIN_ZENTAO_API_VERSION"),
        env.get("ZENTAO_API_VERSION"),
    )

    if not url or (not token and (not username or not password)):
        fb = load_fallback_file()
        url = url or first_non_empty(fb.get("url"), fb.get("baseUrl"))
        username = username or first_non_empty(fb.get("username"), fb.get("account"))
        password = password or first_non_empty(fb.get("password"))
        token = token or first_non_empty(fb.get("token"))
        api_version = api_version or first_non_empty(fb.get("apiVersion"), fb.get("api_version"))

    api_version = api_version or "v1"
    return {
        "url": url.rstrip("/"),
        "username": username,
        "password": password,
        "token": token,
        "api_version": api_version,
    }


class ZenTaoClient:
    def __init__(self, url: str, username: str, password: str, token: str = "", api_version: str = "v1", timeout: int = 20):
        if not url:
            raise ValueError("缺少禅道服务地址 (url)，请在插件配置或环境变量中设置。")
        self.base_url = url.rstrip("/")
        self.username = username
        self.password = password
        self.token = token
        self.api_version = api_version or "v1"
        self.timeout = timeout

    def _api_url(self, path: str) -> str:
        clean = path if path.startswith("/") else f"/{path}"
        return f"{self.base_url}/api.php/{self.api_version}{clean}"

    def authenticate(self) -> str:
        if self.token:
            return self.token
        if not self.username or not self.password:
            raise ValueError("缺少禅道账号或密码，请在 Astmora 插件配置中填入账号与密码，并确认 bash 传入了 credential_ids: [\"plugin-zentao\"]。")
        payload = json.dumps({"account": self.username, "password": self.password}).encode("utf-8")
        req = urllib.request.Request(
            self._api_url("/tokens"),
            data=payload,
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace")[:300]
            raise RuntimeError(f"禅道登录失败 (HTTP {e.code}): {body}") from None
        except Exception as e:
            raise RuntimeError(f"无法连接禅道服务 ({self.base_url}): {e}") from None

        tok = data.get("token") if isinstance(data, dict) else None
        if not tok:
            raise RuntimeError(f"禅道登录响应未返回 token: {data}")
        self.token = str(tok)
        return self.token

    def request(self, method: str, path: str, params: dict[str, Any] | None = None, body: Any = None) -> Any:
        token = self.authenticate()
        url = self._api_url(path)
        if params:
            filtered = {k: str(v) for k, v in params.items() if v is not None and str(v) != ""}
            if filtered:
                sep = "&" if "?" in url else "?"
                url = f"{url}{sep}{urllib.parse.urlencode(filtered)}"

        headers = {
            "Token": token,
            "Accept": "application/json",
        }
        data_bytes = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8")

        req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method.upper())
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8")
                if not raw.strip():
                    return {}
                return json.loads(raw)
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")[:500]
            raise RuntimeError(f"ZenTao API {method.upper()} {path} 失败 (HTTP {e.code}): {err_body}") from None
        except Exception as e:
            raise RuntimeError(f"ZenTao API {method.upper()} {path} 请求异常: {e}") from None

    def fetch_all_pages(self, path: str, list_key: str, max_items: int = 500, page_size: int = 100) -> tuple[list[dict[str, Any]], int]:
        items: list[dict[str, Any]] = []
        page = 1
        total = 0
        while len(items) < max_items:
            res = self.request("GET", path, params={"page": page, "limit": page_size})
            batch = res.get(list_key) if isinstance(res, dict) else []
            if not isinstance(batch, list):
                batch = []
            total = int(res.get("total", len(batch))) if isinstance(res, dict) else len(batch)
            items.extend(batch)
            if not batch or len(items) >= total or len(batch) < page_size:
                break
            page += 1
        return items[:max_items], total


def compact_bug(b: dict[str, Any], include_detail: bool = False) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": b.get("id"),
        "product": b.get("product"),
        "project": b.get("project"),
        "execution": b.get("execution"),
        "title": b.get("title"),
        "status": b.get("status"),
        "statusName": b.get("statusName"),
        "severity": b.get("severity"),
        "pri": b.get("pri"),
        "type": b.get("type"),
        "openedBy": user_label(b.get("openedBy")),
        "openedDate": b.get("openedDate"),
        "assignedTo": user_label(b.get("assignedTo")),
        "assignedToAccount": user_account(b.get("assignedTo")),
        "resolvedBy": user_label(b.get("resolvedBy")),
        "resolution": b.get("resolution"),
        "resolvedDate": b.get("resolvedDate"),
        "lastEditedDate": b.get("lastEditedDate"),
    }
    if include_detail:
        out["steps"] = strip_html(b.get("steps"))
        out["openedBuild"] = b.get("openedBuild")
        out["resolvedBuild"] = b.get("resolvedBuild")
        out["story"] = b.get("story")
        out["module"] = b.get("module")
        out["confirmed"] = b.get("confirmed")
        actions = b.get("actions")
        if isinstance(actions, list):
            out["actions"] = [
                {
                    "date": a.get("date"),
                    "actor": user_label(a.get("actor")),
                    "action": a.get("action"),
                    "comment": strip_html(a.get("comment")),
                }
                for a in actions[-15:]
                if isinstance(a, dict)
            ]
    return out


def compact_story(s: dict[str, Any], include_detail: bool = False) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": s.get("id"),
        "product": s.get("product"),
        "title": s.get("title"),
        "status": s.get("status"),
        "stage": s.get("stage"),
        "pri": s.get("pri"),
        "category": s.get("category"),
        "estimate": s.get("estimate"),
        "openedBy": user_label(s.get("openedBy")),
        "openedDate": s.get("openedDate"),
        "assignedTo": user_label(s.get("assignedTo")),
        "assignedToAccount": user_account(s.get("assignedTo")),
        "plan": s.get("plan"),
        "planTitle": s.get("planTitle"),
    }
    if include_detail:
        out["spec"] = strip_html(s.get("spec"))
        out["verify"] = strip_html(s.get("verify"))
        out["version"] = s.get("version")
        out["lastEditedDate"] = s.get("lastEditedDate")
    return out


def compact_task(t: dict[str, Any], include_detail: bool = False) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": t.get("id"),
        "project": t.get("project"),
        "execution": t.get("execution"),
        "name": t.get("name"),
        "status": t.get("status"),
        "type": t.get("type"),
        "pri": t.get("pri"),
        "estimate": t.get("estimate"),
        "consumed": t.get("consumed"),
        "left": t.get("left"),
        "assignedTo": user_label(t.get("assignedTo")),
        "assignedToAccount": user_account(t.get("assignedTo")),
        "deadline": t.get("deadline"),
        "openedBy": user_label(t.get("openedBy")),
        "openedDate": t.get("openedDate"),
    }
    if include_detail:
        out["desc"] = strip_html(t.get("desc"))
        out["story"] = t.get("story")
        out["finishedBy"] = user_label(t.get("finishedBy"))
        out["finishedDate"] = t.get("finishedDate")
    return out


def parse_json_arg(raw: str) -> Any:
    try:
        return json.loads(raw)
    except json.JSONDecodeError as e:
        raise ValueError(f"--data 不是合法 JSON: {e}") from None


def run_selftest() -> dict[str, Any]:
    checks: list[dict[str, Any]] = []

    cleaned = strip_html("<p>步骤1<br/>步骤2 &amp; 验证</p>")
    checks.append({"name": "strip_html", "ok": cleaned == "步骤1\n步骤2 & 验证"})

    lbl = user_label({"account": "zhangsan", "realname": "张三"})
    checks.append({"name": "user_label", "ok": lbl == "张三 (zhangsan)"})

    c = ZenTaoClient("https://zentao.example.com/", "demo", "demo", token="tok", api_version="v1")
    checks.append({"name": "api_url", "ok": c._api_url("/products") == "https://zentao.example.com/api.php/v1/products"})

    failed = [x for x in checks if not x["ok"]]
    return {
        "ok": len(failed) == 0,
        "checks_passed": len(checks) - len(failed),
        "checks_failed": len(failed),
        "checks": checks,
    }


def emit(data: Any, code: int = 0) -> int:
    print(json.dumps(data, ensure_ascii=False, indent=2))
    return code


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="ZenTao REST API v1 CLI")
    p.add_argument("--url", default="", help="Override ZenTao base URL")
    p.add_argument("--username", default="", help="Override ZenTao username")
    p.add_argument("--api-version", default="", help="Override ZenTao API version (default v1)")
    p.add_argument("--raw-json", action="store_true", help="Return raw ZenTao API response without compacting")

    sub = p.add_subparsers(dest="command", required=True)

    sub.add_parser("selftest", help="Run offline self-test")
    sub.add_parser("whoami", help="Show current authenticated user")
    sub.add_parser("overview", help="Dashboard overview of products, projects, executions and bug counts")
    sub.add_parser("programs", help="List programs")

    u = sub.add_parser("users", help="List users")
    u.add_argument("--limit", type=int, default=100)
    u.add_argument("--page", type=int, default=1)
    u.add_argument("--search", default="")

    sub.add_parser("products", help="List products")
    prod = sub.add_parser("product", help="Get product detail")
    prod.add_argument("id", type=int)

    plans = sub.add_parser("plans", help="List product plans")
    plans.add_argument("product_id", type=int)

    rels = sub.add_parser("releases", help="List product releases")
    rels.add_argument("product_id", type=int)

    sub.add_parser("projects", help="List projects")
    proj = sub.add_parser("project", help="Get project detail")
    proj.add_argument("id", type=int)

    execs = sub.add_parser("executions", help="List executions")
    execs.add_argument("--project", type=int, default=0)
    ex = sub.add_parser("execution", help="Get execution detail")
    ex.add_argument("id", type=int)

    bugs = sub.add_parser("bugs", help="List bugs in a product")
    bugs.add_argument("product_id", type=int)
    bugs.add_argument("--status", default="", help="Filter by status: active|resolved|closed|all")
    bugs.add_argument("--assigned-to", default="", help="Filter by assignee account or name")
    bugs.add_argument("--severity", type=int, default=0, help="Filter by severity (1-4)")
    bugs.add_argument("--search", default="", help="Keyword filter on title")
    bugs.add_argument("--limit", type=int, default=50)
    bugs.add_argument("--page", type=int, default=1)

    bug = sub.add_parser("bug", help="Get bug detail")
    bug.add_argument("id", type=int)

    bc = sub.add_parser("bug-create", help="Create a bug")
    bc.add_argument("--product", type=int, required=True)
    bc.add_argument("--title", required=True)
    bc.add_argument("--severity", type=int, default=3)
    bc.add_argument("--pri", type=int, default=3)
    bc.add_argument("--type", default="codeerror")
    bc.add_argument("--steps", default="")
    bc.add_argument("--assigned-to", default="")
    bc.add_argument("--project", type=int, default=0)
    bc.add_argument("--execution", type=int, default=0)
    bc.add_argument("--opened-build", default="trunk")

    bu = sub.add_parser("bug-update", help="Update a bug via PUT /bugs/<id>")
    bu.add_argument("id", type=int)
    bu.add_argument("--data", required=True, help="JSON object of fields to update")

    ba = sub.add_parser("bug-assign", help="Assign a bug")
    ba.add_argument("id", type=int)
    ba.add_argument("--to", required=True, help="Target user account")
    ba.add_argument("--comment", default="")

    br = sub.add_parser("bug-resolve", help="Resolve a bug")
    br.add_argument("id", type=int)
    br.add_argument("--resolution", default="fixed", help="fixed|bydesign|duplicate|external|notrepro|postponed|willnotfix")
    br.add_argument("--resolved-build", default="trunk")
    br.add_argument("--duplicate-bug", type=int, default=0)
    br.add_argument("--assigned-to", default="")
    br.add_argument("--comment", default="")

    bcl = sub.add_parser("bug-close", help="Close a bug")
    bcl.add_argument("id", type=int)
    bcl.add_argument("--comment", default="")

    stories = sub.add_parser("stories", help="List stories in a product")
    stories.add_argument("product_id", type=int)
    stories.add_argument("--status", default="")
    stories.add_argument("--assigned-to", default="")
    stories.add_argument("--search", default="")
    stories.add_argument("--limit", type=int, default=50)
    stories.add_argument("--page", type=int, default=1)

    story = sub.add_parser("story", help="Get story detail")
    story.add_argument("id", type=int)

    sc = sub.add_parser("story-create", help="Create a story")
    sc.add_argument("--product", type=int, required=True)
    sc.add_argument("--title", required=True)
    sc.add_argument("--pri", type=int, default=3)
    sc.add_argument("--category", default="feature")
    sc.add_argument("--spec", default="")
    sc.add_argument("--verify", default="")
    sc.add_argument("--plan", type=int, default=0)
    sc.add_argument("--assigned-to", default="")

    su = sub.add_parser("story-update", help="Update a story via PUT /stories/<id>")
    su.add_argument("id", type=int)
    su.add_argument("--data", required=True)

    tasks = sub.add_parser("tasks", help="List tasks in an execution")
    tasks.add_argument("execution_id", type=int)
    tasks.add_argument("--status", default="")
    tasks.add_argument("--assigned-to", default="")
    tasks.add_argument("--search", default="")
    tasks.add_argument("--limit", type=int, default=50)
    tasks.add_argument("--page", type=int, default=1)

    task = sub.add_parser("task", help="Get task detail")
    task.add_argument("id", type=int)

    tc = sub.add_parser("task-create", help="Create a task in an execution")
    tc.add_argument("--execution", type=int, required=True)
    tc.add_argument("--name", required=True)
    tc.add_argument("--type", default="devel")
    tc.add_argument("--pri", type=int, default=3)
    tc.add_argument("--estimate", type=float, default=0)
    tc.add_argument("--assigned-to", default="")
    tc.add_argument("--desc", default="")
    tc.add_argument("--story", type=int, default=0)
    tc.add_argument("--deadline", default="")

    tu = sub.add_parser("task-update", help="Update a task via PUT /tasks/<id>")
    tu.add_argument("id", type=int)
    tu.add_argument("--data", required=True)

    tcs = sub.add_parser("testcases", help="List testcases in a product")
    tcs.add_argument("product_id", type=int)
    tcs.add_argument("--limit", type=int, default=50)
    tcs.add_argument("--page", type=int, default=1)

    tcd = sub.add_parser("testcase", help="Get testcase detail")
    tcd.add_argument("id", type=int)

    raw = sub.add_parser("raw", help="Raw ZenTao v1 REST API request")
    raw.add_argument("method", choices=["GET", "POST", "PUT", "DELETE", "get", "post", "put", "delete"])
    raw.add_argument("path", help="API path, e.g. /products/2/bugs?limit=10")
    raw.add_argument("--data", default="", help="Optional JSON request body")

    return p


def filter_items(
    items: list[dict[str, Any]],
    status: str = "",
    assigned_to: str = "",
    search: str = "",
    severity: int = 0,
    title_key: str = "title",
) -> list[dict[str, Any]]:
    st = status.strip().lower()
    asg = assigned_to.strip().lower()
    kw = search.strip().lower()
    out = []
    for item in items:
        if st and st != "all":
            if str(item.get("status") or "").strip().lower() != st:
                continue
        if asg:
            acc = user_account(item.get("assignedTo")).lower()
            lbl = user_label(item.get("assignedTo")).lower()
            if asg not in acc and asg not in lbl:
                continue
        if severity and int(item.get("severity") or 0) != severity:
            continue
        if kw:
            t = str(item.get(title_key) or "").lower()
            if kw not in t:
                continue
        out.append(item)
    return out


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "selftest":
        res = run_selftest()
        return emit(res, 0 if res["ok"] else 1)

    try:
        cfg = resolve_config(args)
        client = ZenTaoClient(
            url=cfg["url"],
            username=cfg["username"],
            password=cfg["password"],
            token=cfg["token"],
            api_version=cfg["api_version"],
        )

        cmd = args.command

        if cmd == "whoami":
            res = client.request("GET", "/user")
            if args.raw_json:
                return emit({"ok": True, "data": res})
            prof = res.get("profile", res) if isinstance(res, dict) else res
            return emit({
                "ok": True,
                "url": cfg["url"],
                "user": {
                    "id": prof.get("id"),
                    "account": prof.get("account"),
                    "realname": prof.get("realname"),
                    "role": prof.get("role"),
                    "email": prof.get("email"),
                    "dept": prof.get("dept"),
                },
            })

        if cmd == "overview":
            prods = client.request("GET", "/products").get("products", [])
            projs = client.request("GET", "/projects").get("projects", [])
            execs = client.request("GET", "/executions").get("executions", [])
            product_summaries = []
            for prod in prods:
                pid = prod.get("id")
                bugs_list, bug_total = client.fetch_all_pages(f"/products/{pid}/bugs", "bugs", max_items=300)
                active_cnt = sum(1 for b in bugs_list if b.get("status") == "active")
                resolved_cnt = sum(1 for b in bugs_list if b.get("status") == "resolved")
                closed_cnt = sum(1 for b in bugs_list if b.get("status") == "closed")
                product_summaries.append({
                    "id": pid,
                    "name": prod.get("name"),
                    "status": prod.get("status"),
                    "po": user_label(prod.get("PO")),
                    "bugs_total": bug_total,
                    "bugs_active": active_cnt,
                    "bugs_resolved": resolved_cnt,
                    "bugs_closed": closed_cnt,
                })
            return emit({
                "ok": True,
                "url": cfg["url"],
                "products": product_summaries,
                "projects": [
                    {"id": p.get("id"), "name": p.get("name"), "status": p.get("status"), "pm": user_label(p.get("PM"))}
                    for p in projs
                ],
                "executions": [
                    {"id": e.get("id"), "name": e.get("name"), "project": e.get("project"), "status": e.get("status")}
                    for e in execs
                ],
            })

        if cmd == "programs":
            res = client.request("GET", "/programs")
            return emit({"ok": True, "data": res})

        if cmd == "users":
            res = client.request("GET", "/users", params={"page": args.page, "limit": args.limit})
            if args.raw_json:
                return emit({"ok": True, "data": res})
            users = res.get("users", [])
            kw = args.search.strip().lower()
            out = []
            for u in users:
                acc = str(u.get("account") or "")
                real = str(u.get("realname") or "")
                if kw and kw not in acc.lower() and kw not in real.lower():
                    continue
                out.append({
                    "id": u.get("id"),
                    "account": acc,
                    "realname": real,
                    "role": u.get("role"),
                    "email": u.get("email"),
                    "dept": u.get("dept"),
                })
            return emit({"ok": True, "total": res.get("total", len(out)), "count": len(out), "users": out})

        if cmd == "products":
            res = client.request("GET", "/products")
            if args.raw_json:
                return emit({"ok": True, "data": res})
            items = [
                {
                    "id": p.get("id"),
                    "name": p.get("name"),
                    "code": p.get("code"),
                    "status": p.get("status"),
                    "type": p.get("type"),
                    "po": user_label(p.get("PO")),
                    "qd": user_label(p.get("QD")),
                    "rd": user_label(p.get("RD")),
                }
                for p in res.get("products", [])
            ]
            return emit({"ok": True, "total": res.get("total", len(items)), "products": items})

        if cmd == "product":
            res = client.request("GET", f"/products/{args.id}")
            return emit({"ok": True, "product": res})

        if cmd == "plans":
            res = client.request("GET", f"/products/{args.product_id}/plans")
            return emit({"ok": True, "data": res})

        if cmd == "releases":
            res = client.request("GET", f"/products/{args.product_id}/releases")
            return emit({"ok": True, "data": res})

        if cmd == "projects":
            res = client.request("GET", "/projects")
            if args.raw_json:
                return emit({"ok": True, "data": res})
            items = [
                {
                    "id": p.get("id"),
                    "name": p.get("name"),
                    "code": p.get("code"),
                    "status": p.get("status"),
                    "begin": p.get("begin"),
                    "end": p.get("end"),
                    "pm": user_label(p.get("PM")),
                }
                for p in res.get("projects", [])
            ]
            return emit({"ok": True, "total": res.get("total", len(items)), "projects": items})

        if cmd == "project":
            res = client.request("GET", f"/projects/{args.id}")
            return emit({"ok": True, "project": res})

        if cmd == "executions":
            ep = f"/projects/{args.project}/executions" if args.project else "/executions"
            res = client.request("GET", ep)
            if args.raw_json:
                return emit({"ok": True, "data": res})
            items = [
                {
                    "id": e.get("id"),
                    "name": e.get("name"),
                    "project": e.get("project"),
                    "status": e.get("status"),
                    "begin": e.get("begin"),
                    "end": e.get("end"),
                    "pm": user_label(e.get("PM")),
                }
                for e in res.get("executions", [])
            ]
            return emit({"ok": True, "total": res.get("total", len(items)), "executions": items})

        if cmd == "execution":
            res = client.request("GET", f"/executions/{args.id}")
            return emit({"ok": True, "execution": res})

        if cmd == "bugs":
            need_filter = bool(args.status or args.assigned_to or args.search or args.severity)
            if need_filter:
                all_items, total = client.fetch_all_pages(f"/products/{args.product_id}/bugs", "bugs", max_items=500)
                filtered = filter_items(
                    all_items,
                    status=args.status,
                    assigned_to=args.assigned_to,
                    search=args.search,
                    severity=args.severity,
                    title_key="title",
                )
                start = (args.page - 1) * args.limit
                page_items = filtered[start : start + args.limit]
                bugs_out = page_items if args.raw_json else [compact_bug(b) for b in page_items]
                return emit({
                    "ok": True,
                    "product_id": args.product_id,
                    "total_in_product": total,
                    "matched": len(filtered),
                    "page": args.page,
                    "limit": args.limit,
                    "bugs": bugs_out,
                })
            res = client.request("GET", f"/products/{args.product_id}/bugs", params={"page": args.page, "limit": args.limit})
            if args.raw_json:
                return emit({"ok": True, "data": res})
            items = [compact_bug(b) for b in res.get("bugs", [])]
            return emit({
                "ok": True,
                "product_id": args.product_id,
                "total": res.get("total", len(items)),
                "page": res.get("page", args.page),
                "limit": res.get("limit", args.limit),
                "bugs": items,
            })

        if cmd == "bug":
            res = client.request("GET", f"/bugs/{args.id}")
            return emit({"ok": True, "bug": res if args.raw_json else compact_bug(res, include_detail=True)})

        if cmd == "bug-create":
            payload: dict[str, Any] = {
                "title": args.title,
                "severity": args.severity,
                "pri": args.pri,
                "type": args.type,
                "openedBuild": [args.opened_build] if args.opened_build else ["trunk"],
            }
            if args.steps:
                payload["steps"] = args.steps
            if args.assigned_to:
                payload["assignedTo"] = args.assigned_to
            if args.project:
                payload["project"] = args.project
            if args.execution:
                payload["execution"] = args.execution
            res = client.request("POST", f"/products/{args.product}/bugs", body=payload)
            return emit({"ok": True, "bug": res if args.raw_json else compact_bug(res, include_detail=True)})

        if cmd == "bug-update":
            payload = parse_json_arg(args.data)
            res = client.request("PUT", f"/bugs/{args.id}", body=payload)
            return emit({"ok": True, "bug": res if args.raw_json else compact_bug(res, include_detail=True)})

        if cmd == "bug-assign":
            payload: dict[str, Any] = {"assignedTo": args.to}
            if args.comment:
                payload["comment"] = args.comment
            res = client.request("PUT", f"/bugs/{args.id}", body=payload)
            return emit({"ok": True, "bug": res if args.raw_json else compact_bug(res, include_detail=True)})

        if cmd == "bug-resolve":
            payload = {
                "resolution": args.resolution,
                "resolvedBuild": args.resolved_build,
            }
            if args.duplicate_bug:
                payload["duplicateBug"] = args.duplicate_bug
            if args.assigned_to:
                payload["assignedTo"] = args.assigned_to
            if args.comment:
                payload["comment"] = args.comment
            res = client.request("POST", f"/bugs/{args.id}/resolve", body=payload)
            return emit({"ok": True, "result": res})

        if cmd == "bug-close":
            payload = {"comment": args.comment} if args.comment else {}
            res = client.request("POST", f"/bugs/{args.id}/close", body=payload)
            return emit({"ok": True, "result": res})

        if cmd == "stories":
            need_filter = bool(args.status or args.assigned_to or args.search)
            if need_filter:
                all_items, total = client.fetch_all_pages(f"/products/{args.product_id}/stories", "stories", max_items=500)
                filtered = filter_items(all_items, status=args.status, assigned_to=args.assigned_to, search=args.search, title_key="title")
                start = (args.page - 1) * args.limit
                page_items = filtered[start : start + args.limit]
                out_items = page_items if args.raw_json else [compact_story(s) for s in page_items]
                return emit({
                    "ok": True,
                    "product_id": args.product_id,
                    "total_in_product": total,
                    "matched": len(filtered),
                    "stories": out_items,
                })
            res = client.request("GET", f"/products/{args.product_id}/stories", params={"page": args.page, "limit": args.limit})
            if args.raw_json:
                return emit({"ok": True, "data": res})
            items = [compact_story(s) for s in res.get("stories", [])]
            return emit({"ok": True, "product_id": args.product_id, "total": res.get("total", len(items)), "stories": items})

        if cmd == "story":
            res = client.request("GET", f"/stories/{args.id}")
            return emit({"ok": True, "story": res if args.raw_json else compact_story(res, include_detail=True)})

        if cmd == "story-create":
            payload = {
                "product": args.product,
                "title": args.title,
                "pri": args.pri,
                "category": args.category,
                "spec": args.spec,
                "verify": args.verify,
            }
            if args.plan:
                payload["plan"] = args.plan
            if args.assigned_to:
                payload["assignedTo"] = args.assigned_to
            res = client.request("POST", "/stories", body=payload)
            return emit({"ok": True, "story": res if args.raw_json else compact_story(res, include_detail=True)})

        if cmd == "story-update":
            payload = parse_json_arg(args.data)
            res = client.request("PUT", f"/stories/{args.id}", body=payload)
            return emit({"ok": True, "story": res if args.raw_json else compact_story(res, include_detail=True)})

        if cmd == "tasks":
            need_filter = bool(args.status or args.assigned_to or args.search)
            if need_filter:
                all_items, total = client.fetch_all_pages(f"/executions/{args.execution_id}/tasks", "tasks", max_items=500)
                filtered = filter_items(all_items, status=args.status, assigned_to=args.assigned_to, search=args.search, title_key="name")
                start = (args.page - 1) * args.limit
                page_items = filtered[start : start + args.limit]
                out_items = page_items if args.raw_json else [compact_task(t) for t in page_items]
                return emit({
                    "ok": True,
                    "execution_id": args.execution_id,
                    "total_in_execution": total,
                    "matched": len(filtered),
                    "tasks": out_items,
                })
            res = client.request("GET", f"/executions/{args.execution_id}/tasks", params={"page": args.page, "limit": args.limit})
            if args.raw_json:
                return emit({"ok": True, "data": res})
            items = [compact_task(t) for t in res.get("tasks", [])]
            return emit({"ok": True, "execution_id": args.execution_id, "total": res.get("total", len(items)), "tasks": items})

        if cmd == "task":
            res = client.request("GET", f"/tasks/{args.id}")
            return emit({"ok": True, "task": res if args.raw_json else compact_task(res, include_detail=True)})

        if cmd == "task-create":
            payload = {
                "name": args.name,
                "type": args.type,
                "pri": args.pri,
            }
            if args.estimate:
                payload["estimate"] = args.estimate
            if args.assigned_to:
                payload["assignedTo"] = [args.assigned_to]
            if args.desc:
                payload["desc"] = args.desc
            if args.story:
                payload["story"] = args.story
            if args.deadline:
                payload["deadline"] = args.deadline
            res = client.request("POST", f"/executions/{args.execution}/tasks", body=payload)
            return emit({"ok": True, "task": res if args.raw_json else compact_task(res, include_detail=True)})

        if cmd == "task-update":
            payload = parse_json_arg(args.data)
            res = client.request("PUT", f"/tasks/{args.id}", body=payload)
            return emit({"ok": True, "task": res if args.raw_json else compact_task(res, include_detail=True)})

        if cmd == "testcases":
            res = client.request("GET", f"/products/{args.product_id}/testcases", params={"page": args.page, "limit": args.limit})
            return emit({"ok": True, "data": res})

        if cmd == "testcase":
            res = client.request("GET", f"/testcases/{args.id}")
            return emit({"ok": True, "testcase": res})

        if cmd == "raw":
            body = parse_json_arg(args.data) if args.data else None
            res = client.request(args.method.upper(), args.path, body=body)
            return emit({"ok": True, "data": res})

        return emit({"ok": False, "error": f"未知子命令: {cmd}"}, 2)
    except Exception as exc:
        return emit({"ok": False, "error": str(exc)}, 1)


if __name__ == "__main__":
    raise SystemExit(main())
