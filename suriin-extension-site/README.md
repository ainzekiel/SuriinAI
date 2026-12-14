# Extension landing page

Serve only the public directory. The Flask application and Chrome extension source live one level above this folder.

From the repository root, build a local scanner and start a loopback preview.

~~~powershell
py suriin-extension-site/package_extension.py --local
py -m http.server 5166 --bind 127.0.0.1 --directory suriin-extension-site/public
~~~

Open http://127.0.0.1:5166/. Run Flask separately on port 5000 for local scanning. The theme script mirrors the web application's static/js/theme.js. The two pages share their saved preference when hosted under the same origin.

For a hosted release, run the helper with `--origin https://suriin-ai.duckdns.org` instead of `--local`. Publish release.js with its matching ZIP. Review the page copy for the target origin and replace local setup instructions before publication.

The following media are maintained separately. Place the approved copies at these paths under public for a complete preview.

- [assets/demo.mp4](https://suriin-ai.duckdns.org/extension/assets/demo.mp4) alongside the included captions
- [downloads/SuriinAI-Manual.pdf](https://suriin-ai.duckdns.org/extension/downloads/SuriinAI-Manual.pdf)

The live site serves this page at [/extension/](https://suriin-ai.duckdns.org/extension/) with the production ZIP at [/SuriinAI-Scanner.zip](https://suriin-ai.duckdns.org/SuriinAI-Scanner.zip).
