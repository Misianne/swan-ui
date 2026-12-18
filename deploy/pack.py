"""Create a whitelisted source archive for the server and local integration tools."""
import hashlib
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parent.parent
output = root / "swan-ui-deploy.zip"
paths = {root / item for item in (
    "LICENSE", "components/LICENSE", "THIRD_PARTY_NOTICES.md",
    # The access and entitlement tests use synthetic fixtures from these tools.
    "docs/pilot/53.md", "tools/pilot/roadmap/routes.mjs",
    "tools/pilot/access/run.mjs", "tools/pilot/access/scenarios.mjs",
    "tools/pilot/entitlements/report.mjs", "tools/pilot/entitlements/samples.mjs",
    "Dockerfile", ".dockerignore", "compose.yaml", "deploy/Caddyfile",
    "deploy/.env.example", "deploy/README.md", "deploy/pack.py",
    "deploy/上游更新.md", "deploy/运营手册.md", ".github/workflows/liquid-glass-upstream.yml",
    ".github/workflows/swan-production.yml",
    "deploy/创作编辑器.md", "deploy/会员与账户.md", "deploy/AI交付.md", "deploy/组件性能与推荐.md",
    "deploy/发布包检查.md", "deploy/Caddyfile.maintenance", "deploy/上线运行手册.md",
    "deploy/P0上线保障.md", "deploy/社区运营.md", "deploy/演示商业化.md", "deploy/网站案例.md",
    "deploy/资源发现与推荐控制.md", "deploy/运营权限与质量.md", "deploy/界面设计.md",
    "deploy/网站预览安全.md", "deploy/项目板.md",
    "deploy/backup-center.mjs", "deploy/backup-restore.ps1", "deploy/health-check.ps1",
    "deploy/release-gate.ps1", "deploy/release-gate-checks.py",
)}
deployment_files = {path.relative_to(root).as_posix() for path in paths if path.parent == root / "deploy"}
for line in (root / ".dockerignore").read_text(encoding="utf-8").splitlines():
    if not line.startswith(("!liquid-glass/", "!prototype/", "!integrations/")):
        continue
    pattern = line[1:]
    paths.update(root.glob(pattern + "/*" if pattern.endswith("/**") else pattern))
paths.discard(root / "liquid-glass/scripts/workspace.tsx")

excluded = {"node_modules", ".data", ".tmp", ".git", ".output", "__pycache__", "routetree.gen.ts"}
secret_names = {
    ".npmrc", ".netrc", ".pypirc", ".git-credentials", ".gitconfig", ".htpasswd",
    ".pgpass", ".my.cnf", ".dockercfg", ".kubeconfig", "id_rsa", "id_dsa",
    "id_ecdsa", "id_ed25519", "authorized_keys", "known_hosts", "credentials",
    "smtp.key",
}
secret_parts = {".aws", ".ssh", ".gnupg", ".azure", ".kube", ".docker"}
private_suffixes = {
    ".zip", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar",
    ".jar", ".war", ".ear", ".whl", ".egg", ".zst", ".lz4", ".lzma", ".cab", ".apk", ".aab",
    ".db", ".db-shm", ".db-wal", ".sqlite", ".sqlite3", ".sqlite-shm", ".sqlite-wal",
    ".pem", ".key", ".crt", ".cer", ".der", ".p12", ".pfx", ".jks", ".keystore",
    ".kdbx", ".ovpn", ".ppk", ".asc", ".gpg", ".vsix", ".sha256", ".hmac", ".snapshot",
}
binary_suffixes = {
    ".avif", ".bmp", ".eot", ".flac", ".gif", ".ico", ".jpeg", ".jpg", ".mkv",
    ".mov", ".mp3", ".mp4", ".mpeg", ".ogg", ".otf", ".pdf", ".png", ".ttf",
    ".wav", ".webm", ".webp", ".woff", ".woff2",
    *private_suffixes,
}
private_key_pattern = re.compile(
    rb"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"
)
allowed_environment_file = "deploy/.env.example"
allowed_hidden_files = {
    ".dockerignore",
    "deploy/.env.example",
    "integrations/swan-ai-vscode/.vscodeignore",
}
allowed_workflows = {
    ".github/workflows/liquid-glass-upstream.yml",
    ".github/workflows/swan-production.yml",
}
allowed_hidden_paths = allowed_hidden_files | allowed_workflows


def clean_path_part(part):
    return part.rstrip(" .").casefold()


def add_sources(archive):
    for file in sorted(paths):
        member = file.relative_to(root)
        parts = member.parts
        normalized_parts = tuple(clean_path_part(part) for part in parts)
        if (
            excluded.intersection(normalized_parts)
            or any(part.startswith(".tmp-") or part.startswith(".tmp.") for part in normalized_parts)
        ):
            continue
        current = file
        while current != root:
            if current.is_symlink():
                raise ValueError(f"Unexpected link in build source: {member.as_posix()}")
            current = current.parent
        if not file.is_file():
            continue
        normalized = "/".join(normalized_parts)
        lower_name = clean_path_part(file.name)
        if any(part in {"", ".", ".."} or part.rstrip(" .") != part or ":" in part or "\\" in part for part in parts):
            raise ValueError(f"Unsafe path in build source: {member.as_posix()}")
        if normalized.startswith(("liquid-glass/public/film/", "prototype/demo/")):
            raise ValueError(f"Non-distributable source: {member.as_posix()}")
        if any(part.startswith(".") for part in parts) and member.as_posix() not in allowed_hidden_paths:
            raise ValueError(f"Unexpected hidden file in build source: {member.as_posix()}")
        if normalized != allowed_environment_file and lower_name.startswith(".env"):
            raise ValueError(f"Unexpected environment file in build source: {member.as_posix()}")
        if not file.resolve().is_relative_to(root):
            raise ValueError("Unexpected link in build source")
        if (
            lower_name in secret_names
            or secret_parts.intersection(normalized_parts)
            or any(
                part.lower().startswith(".env.") and
                not (normalized == allowed_environment_file and part == ".env.example")
                for part in normalized_parts
            )
        ):
            raise ValueError(f"Unexpected credential file in build source: {normalized}")
        suffix = file.suffix.lower()
        if suffix in private_suffixes or re.search(r"\.(?:db|sqlite3?)(?:[.-]|$)", lower_name):
            raise ValueError(f"Unexpected private file in build source: {normalized}")
        if suffix not in binary_suffixes:
            if file.stat().st_size > 3 * 1024 * 1024:
                raise ValueError(f"Source exceeds text scan limit: {normalized}")
            if private_key_pattern.search(file.read_bytes()):
                raise ValueError(f"Private key material found in build source: {normalized}")
        archive.write(file, member.as_posix())


# A failed export cannot truncate the last usable release.
with TemporaryDirectory(dir=root) as tmp:
    staged = Path(tmp) / output.name
    checksum = staged.with_suffix(".zip.sha256")
    with ZipFile(staged, "w", compression=ZIP_DEFLATED) as archive:
        add_sources(archive)
    with ZipFile(staged) as archive:
        required = {
            *deployment_files, "compose.yaml", "Dockerfile", ".dockerignore",
            "docs/pilot/53.md", "tools/pilot/roadmap/routes.mjs",
            "tools/pilot/access/run.mjs", "tools/pilot/access/scenarios.mjs",
            "tools/pilot/entitlements/report.mjs", "tools/pilot/entitlements/samples.mjs",
            "prototype/src/compile-service.mjs", "prototype/src/compile-worker.mjs",
            "prototype/src/generation.mjs", "prototype/src/generation-model.mjs",
            "liquid-glass/src/site/space/lab-compile.ts", "liquid-glass/src/site/space/lab-generation.tsx",
            "prototype/package.json", "prototype/roadmap.json",
            "prototype/src/workspace-items.ts", "prototype/src/preview-globals.js", "prototype/src/preview-theme.css",
            "liquid-glass/package.json", "liquid-glass/pnpm-workspace.yaml", "liquid-glass/upstream.json",
            "liquid-glass/tsconfig.json", "liquid-glass/vite.config.ts", "liquid-glass/scripts/file-build.mjs",
            "liquid-glass/scripts/file-preview.tsx", "liquid-glass/scripts/verify-static-build.mjs",
            "liquid-glass/public/LICENSE.txt", "liquid-glass/public/fonts/fonts.css", "liquid-glass/public/favicon.svg",
            "prototype/src/render-tiles.py", "liquid-glass/scripts/async-glass.ts", "liquid-glass/scripts/compact-directory.ts",
            "liquid-glass/tests/async-glass.test.mjs",
            *(f"prototype/src/{name}.mjs" for name in ("compression","gallery-query","gallery-tiles","recommendations","render-tiles",
               "preview-frame","preview-inputs","preview-styles","preview-registry","preview-adapter","preview-adapter-context",
               "studio-project","studio-runtime","account-recovery","member-admin","temporary-password","creator-insights","visual-index",
               "health-center","backup-signing","project-boards","ops-roles","ops-quality","request-limits",
               "security-headers","site-preview","studio-content","studio-project","studio-runtime")),
            *(f"prototype/src/preview-{name}.jsx" for name in ("runtime","samples","memory","adapter-sample","compounds",
               "family-ai","family-collections","family-ui","invocations")),
            *(f"prototype/tests/{name}.test.mjs" for name in ("gallery","operations-member","temporary-password","ai-handoff","preview-compounds",
               "community-growth","project-boards","boards-audit","ops-roles","ops-quality","p0-account-lifecycle",
               "security-boundaries","security-role-matrix","site-preview","site-cover","showcase","demo-commerce","ai-local-delivery")),
            *(f"liquid-glass/src/site/{name}" for name in ("collection/gallery.tsx","collection/related.tsx","collection/browse.ts",
               "native.css","collection/site-cover.ts","collection/search-advanced.tsx","collection/showcase/shell.tsx",
               "collection/grid.ts","collection/snapshot-preview.tsx","ops/recommend.tsx","ops/recommend.css","ai-handoff/index.tsx",
               "ai-handoff/handoff.ts","ai-handoff/panel.tsx","ai-handoff/studio.tsx","ai-handoff/delivery.ts",
               "ai-handoff/local-library.ts","ai-handoff/zip-bundle.ts","ai-handoff/account-import.ts",
               "space/lab-editor.tsx","space/lab-project.ts","space/recovery.tsx","ops/commercial-tools.tsx")),
            "prototype/server.mjs", "prototype/src/account-backup.mjs", "prototype/src/paired-backup.mjs",
            "prototype/src/service-status.mjs", "prototype/src/feature-cover.mjs",
            "prototype/src/operations-center.mjs", "prototype/src/support.mjs", "prototype/src/editorial.mjs",
            "prototype/src/invitations.mjs", "liquid-glass/src/site/ops/invitations.tsx", "liquid-glass/src/site/ops/invitations.css",
            "liquid-glass/src/site/event-types.ts", "liquid-glass/src/site/activity.ts",
            *(f"liquid-glass/src/site/ops/{view}.tsx" for view in ("operations-center","features","batch","engagement")),
            *(f"liquid-glass/src/site/space/{view}.tsx" for view in ("feedback","feature","feedback-link")),
            "prototype/src/operations.mjs", "prototype/src/traffic.mjs", "prototype/src/publication.mjs",
            "prototype/src/desk.mjs", "prototype/src/studio.mjs", "prototype/src/studio-content.mjs", "prototype/src/community-share.mjs",
            "prototype/tests/studio.test.mjs", "liquid-glass/src/routes/dashboard.tsx",
            "prototype/tests/platform.test.mjs",
            "prototype/src/request-guard.mjs", "prototype/tests/member-mail.test.mjs",
            *(f"prototype/src/{module}.mjs" for module in ("platform","community-store","creator-network","curation","source-index","member-life","member-mail","demo-commerce","rights")),
            *(f"liquid-glass/src/routes/{{-$locale}}/{view}.tsx" for view in ("privacy","copyright")),
            *(f"liquid-glass/src/site/ops/{view}.tsx" for view in ("platform","curation","commercial","trust","management")),
            *(f"liquid-glass/src/site/space/{view}.tsx" for view in ("personal","profile","profile-media","wallet","income","feedback","legal","security","portal")),
            "liquid-glass/src/site/space/income-model.ts", "liquid-glass/src/site/space/income.css",
            "liquid-glass/src/site/space/lab-fullscreen.css", "liquid-glass/src/site/space/profile-media.css",
            "prototype/src/profile-media.mjs", "prototype/tests/profile-media.test.mjs", "prototype/tests/creator-statement.test.mjs",
            "liquid-glass/src/site/space/policy-version.ts",
            "liquid-glass/src/routes/{-$locale}/community.tsx", "liquid-glass/src/site/ops/review.tsx",
            *(f"liquid-glass/src/site/space/{view}.tsx" for view in ("workspace","community","editor","library")),
            "liquid-glass/src/routes/admin.tsx", "liquid-glass/src/site/ops/admin.tsx",
            "prototype/src/launch-check.mjs", "prototype/package-lock.json",
            "integrations/swan-ai-cli/bin/swan-ai.mjs",
            "integrations/swan-ai-cli/package.json",
            "integrations/swan-ai-cli/README.md",
            "integrations/swan-ai-cli/LICENSE",
            *(f"integrations/swan-ai-cli/src/{name}.mjs" for name in ("apply", "cli", "clipboard", "core", "i18n", "prompt")),
            "integrations/swan-ai-vscode/extension.js",
            "integrations/swan-ai-vscode/package.json",
            "integrations/swan-ai-vscode/README.md",
            "integrations/swan-ai-vscode/.vscodeignore", "integrations/swan-ai-vscode/LICENSE",
            "integrations/swan-ai-vscode/CHANGELOG.md", "integrations/swan-ai-vscode/build-vsix.py",
            "integrations/swan-ai-vscode/verify-vsix.py",
            *(f"integrations/swan-ai-vscode/lib/{name}.cjs" for name in ("api", "constants", "library", "messages", "prompt")),
            *(f"integrations/swan-ai-vscode/package.nls{locale}.json" for locale in ("", ".zh-cn", ".ko", ".ja", ".tr")),
            "integrations/README.md", "integrations/README.en.md", "integrations/tests/verify-ai-browser.py",
            "liquid-glass/pnpm-lock.yaml", "liquid-glass/LICENSE",
            "liquid-glass/public/changelog.md",
            *(f"liquid-glass/public/{lang}/changelog.md" for lang in ("ko", "ja", "tr", "en")),
        }
        for pattern in (
            "prototype/src/*.mjs",
            "prototype/src/*.py",
            "prototype/src/preview-*.jsx",
            "prototype/src/preview-globals.js",
            "prototype/src/preview-theme.css",
            "prototype/tests/*.test.mjs",
            "liquid-glass/scripts/**/*",
            "liquid-glass/tests/*.mjs",
            "integrations/swan-ai-cli/bin/*.mjs",
            "integrations/swan-ai-cli/src/*.mjs",
            "integrations/swan-ai-cli/test/*.mjs",
            "integrations/swan-ai-vscode/lib/*.cjs",
            "integrations/swan-ai-vscode/tests/*.cjs",
            "integrations/swan-ai-vscode/package.nls*.json",
            "integrations/tests/*.py",
        ):
            for file in root.glob(pattern):
                relative = file.relative_to(root)
                parts = relative.parts
                if (
                    file.is_file()
                    and not file.is_symlink()
                    and not excluded.intersection(clean_path_part(part) for part in parts)
                    and not any(part.startswith(".tmp-") or part.startswith(".tmp.") for part in parts)
                    and relative.as_posix() != "liquid-glass/scripts/workspace.tsx"
                ):
                    required.add(relative.as_posix())
        missing = required.difference(archive.namelist())
        if missing or archive.testzip() is not None:
            raise ValueError(f"Invalid deployment archive. Missing files: {sorted(missing)}")
        count = len(archive.namelist())
    digest = hashlib.sha256()
    with staged.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            digest.update(chunk)
    checksum.write_bytes(f"{digest.hexdigest()}  {output.name}\n".encode("ascii"))
    staged.replace(output)
    checksum.replace(output.with_suffix(".zip.sha256"))
    print(f"{output.name} · {count} files · SHA-256 {digest.hexdigest()}")
