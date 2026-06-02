# Authorized Web Security Assessment — Session Brief & Worksheet

## 1. Engagement summary

| Field | Value |
|---|---|
| Target | `https://www.noneyourbeeswax.store/` (host: `noneyourbeeswax.store`) |
| Assessment type | Educational, non-destructive web application security assessment |
| Tester / supervisor | _[your name]_ |
| Site owner (authorizer) | _[student name]_ — operates the site |
| Authorization | Verbal permission granted _[date]_. **Get it in writing — see §2.** |
| Testing window | _[start date]_ → _[end date]_ |
| Prepared | 2026-06-02 |

## 2. Rules of engagement (read first)

- **Scope:** ONLY `noneyourbeeswax.store` and its subdomains. Anything it links out to — payment processors, CDNs, social media, embedded third-party widgets — is **out of scope**.
- **Non-destructive only:** no denial-of-service / load testing, no deleting or altering real data, no automated mass-exploitation (e.g. `sqlmap` dumping a live database). Proof-of-concept payloads must be **benign** (a harmless marker string, never a real exploit).
- **Privacy:** do not view, download, or store real customer personal data. If you can reach it, record _that you could_, not the data itself.
- **Stop conditions:** if you can access real customer data, alter orders, or affect site availability — **stop and report immediately.**
- **Written authorization** (have the student sign/date before testing):
  > I, _[student name]_, owner and operator of noneyourbeeswax.store, authorize _[tester name]_ to perform a non-destructive security assessment of the website and its subdomains between _[start]_ and _[end]_. Testing is limited to identifying security weaknesses and will not intentionally damage the site or expose customer data.

## 3. Prerequisite — network access (one-time, in the web UI)

The session container can only reach the site if the environment's **Network access** allows the host:

1. Cloud icon → hover the environment → **settings** gear.
2. **Network access** → **Custom**.
3. **Allowed domains** (one per line):
   ```
   noneyourbeeswax.store
   *.noneyourbeeswax.store
   ```
4. Keep **"Also include default list of common package managers"** checked. Save.
5. Start a **new** session on that environment (changes don't apply to an already-running one).

## 4. Kick-off prompt (paste as your first message in the new session)

```
I'm running an authorized, non-destructive educational security assessment of
my student's website: https://www.noneyourbeeswax.store/ — I have the student's
permission, and this environment has Custom network access allowing that host.

Read security-assessment.md for scope and rules of engagement, then begin with
non-intrusive reconnaissance only: HTTP response headers, TLS configuration,
security headers, cookie flags, and platform/technology fingerprinting.
Summarize what you find, then propose the next checks before running anything
more active. Stay strictly in scope and non-destructive — benign payloads only.
```
