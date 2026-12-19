#!/usr/bin/env python3
"""Regenera os hashes CSP (script-src) dos blocos <script> inline.

Uso:
  python3 csp_hashes.py index.html            # imprime os 'sha256-...' p/ colar no _headers
  python3 csp_hashes.py index.html _headers   # atualiza a linha script-src do _headers

Por que: os sites sao estaticos (Cloudflare Pages), entao nonce por
requisicao e impossivel. A CSP usa hash de cada bloco inline: script
injetado nao roda, so os blocos exatos do arquivo. ATENCAO: qualquer
edicao num bloco inline muda o hash; rode este script e publique
index.html + _headers JUNTOS, senao a pagina abre em branco.
Handlers inline (onclick=) sao governados por script-src-attr, nao por
estes hashes. Nao ha 'unsafe-eval' em nenhum dos dois sites.
"""
import base64
import hashlib
import pathlib
import re
import sys


def inline_script_hashes(html: str) -> list[str]:
    hashes = []
    for attrs, body in re.findall(r"<script([^>]*)>(.*?)</script>", html, re.S | re.I):
        if re.search(r"\bsrc\s*=", attrs, re.I):
            continue
        digest = base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()
        hashes.append(f"'sha256-{digest}'")
    return hashes


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    html = pathlib.Path(sys.argv[1]).read_text()
    hashes = inline_script_hashes(html)
    print(" ".join(hashes))
    if len(sys.argv) >= 3:
        headers_path = pathlib.Path(sys.argv[2])
        text = headers_path.read_text()
        # troca todos os 'sha256-...' existentes na linha da CSP pelos novos
        new_text, n = re.subn(r"(?:'sha256-[A-Za-z0-9+/=]+'\s*)+", " ".join(hashes) + " ", text, count=1)
        if n == 0:
            print("ERRO: nenhum hash encontrado no _headers para substituir", file=sys.stderr)
            return 1
        headers_path.write_text(new_text)
        print(f"_headers atualizado com {len(hashes)} hash(es)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
