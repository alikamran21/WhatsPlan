"""Build deploy/seccomp/chromium.json from Docker's default seccomp profile.

Docker's default profile only allows the namespace syscalls to containers that
hold CAP_SYS_ADMIN. Chromium's sandbox (NFR-14) creates an unprivileged user
namespace instead, so it needs exactly these extra calls:

  clone    with CLONE_NEWUSER / CLONE_NEWPID / CLONE_NEWNET flags
  unshare  same, for the zygote/renderer sandbox
  setns    to join the namespaces it created
  chroot   to drop filesystem access inside the new user namespace

Everything else stays as strict as Docker's default (clone3 keeps returning
ENOSYS so glibc falls back to clone; mount, bpf, ptrace, keyring, module and
reboot calls stay blocked). The container also runs with cap_drop: [ALL] and
no-new-privileges, so the new namespaces hold no privilege on the host.

Usage:
  curl -sSfLo default.json https://raw.githubusercontent.com/moby/profiles/main/seccomp/default.json
  python make-chromium-profile.py default.json chromium.json
"""
import json
import sys

EXTRA = ["clone", "unshare", "setns", "chroot"]

src, dst = sys.argv[1], sys.argv[2]
with open(src, encoding="utf-8") as f:
    profile = json.load(f)

profile["syscalls"].append({
    "names": EXTRA,
    "action": "SCMP_ACT_ALLOW",
    "comment": "WhatsPlan: Chromium user-namespace sandbox (NFR-14); see make-chromium-profile.py",
})

with open(dst, "w", encoding="utf-8", newline="\n") as f:
    json.dump(profile, f, indent=2)
    f.write("\n")
print(f"wrote {dst} ({len(profile['syscalls'])} rules)")
