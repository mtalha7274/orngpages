# Security

## Reporting a vulnerability

Please report security problems privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability**. Only the maintainers see the report. Don't open a public issue, pull request or
discussion for it.

Include what you found, where (a file, an endpoint, a version or commit), the steps to reproduce it and what an
attacker gains. A proof of concept helps; keep it to your own install.

What happens next:

- We reply within 3 working days.
- We confirm the problem, agree a fix and a date with you, and keep you posted.
- The fix ships in this repository; the advisory is published with it, with a CVE where one applies, and credits you
  unless you'd rather not be named.

Please give us a fair chance to fix the problem before you talk about it publicly; 90 days is the usual limit.

## What's in scope

The code in this repository: the dashboard, the API, the sites host, the worker, the site kit and the self-hosted
stack in `self-hosting/`. A finding in a self-hosted install counts when it comes from our code or our defaults, not
from how a particular server was set up.

Out of scope: denial of service by sheer volume, reports from automated scanners without a working exploit, missing
headers with no shown impact, social engineering, and anything that needs the owner's own password or a server
already taken over.

Please test only against an install you run yourself. Don't test against the hosted service or other people's
sites.

## Supported versions

Fixes land on the main branch and in the next release. Run the latest release; older ones don't get fixes.
