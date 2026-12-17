#!/usr/bin/env python3
"""Coloca uma versão na pasta do canal de atualizações do LOQ Runtime.

uso: publicar-atualizacao.py <pasta do branch atualizacoes> <versão> <zip> <arquivo de notas>
"""
import hashlib, json, pathlib, re, shutil, sys, zipfile

CANAL = "https://raw.githubusercontent.com/lojaquinoo-del/loq-runtime/atualizacoes"
ZIP, SOMAS = "LOQ-Runtime-win64.zip", "SHA256SUMS.txt"

canal, versao, pacote, notas = pathlib.Path(sys.argv[1]), sys.argv[2], pathlib.Path(sys.argv[3]), pathlib.Path(sys.argv[4])
assert re.fullmatch(r"\d+\.\d+\.\d+", versao), "versão inválida"
tag = f"v{versao}"
# Sem a etiqueta, o aplicativo não apaga o .old e recusa a atualização seguinte (2.6.0 a 2.9.1).
with zipfile.ZipFile(pacote) as z:
    ids = [set(re.findall(rb"VODKA-BUILD-ID:([0-9a-f]{12}-\d{14});", z.read(n))) for n in ("LOQ-Runtime.exe", "vodka.exe")]
assert len(ids[0]) == 1 and ids[0] == ids[1], f"compile o launcher com VODKA_BUILD_ID igual ao do motor: {ids}"
destino = canal / "download" / tag
assert not destino.exists(), f"{tag} já foi publicada"
destino.mkdir(parents=True)
shutil.copyfile(pacote, destino / ZIP)
soma = hashlib.sha256((destino / ZIP).read_bytes()).hexdigest()
(destino / SOMAS).write_text(f"{soma}  {ZIP}\n")
dados = {
    "tag_name": tag, "draft": False, "prerelease": False, "name": f"LOQ Runtime {versao}",
    "body": notas.read_text(encoding="utf-8").strip(), "html_url": f"{CANAL}/tag/{tag}",
    "assets": [{"name": n, "size": (destino / n).stat().st_size,
                "browser_download_url": f"{CANAL}/download/{tag}/{n}"} for n in (ZIP, SOMAS)],
}
indice = canal / "index.json"
lista = json.loads(indice.read_text(encoding="utf-8")) if indice.exists() else []
def grava(p, v):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(v, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
grava(canal / "tags" / f"{tag}.json", dados)
grava(indice, [dados, *lista])
grava(canal / "latest.json", dados)
print(tag, soma)
