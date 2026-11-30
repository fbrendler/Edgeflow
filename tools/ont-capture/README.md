# Captura da interface da ONT

Rode **no computador conectado à ONT** (Wi-Fi ou cabo), com Node 18+.

```bash
cd tools/ont-capture
npm init -y && npm i playwright
npx playwright install chromium
```

Linux/macOS:

```bash
ONT_USER='USUARIO_DA_ETIQUETA' ONT_PASS='SENHA_DA_ETIQUETA' node capture.js
```

Windows (PowerShell):

```powershell
$env:ONT_USER='USUARIO_DA_ETIQUETA'; $env:ONT_PASS='SENHA_DA_ETIQUETA'; node capture.js
```

Opcional: `HEADED=1` (ver o navegador), `ONT_URL=http://192.168.0.1`, `OUT=./ont-capture`.

O script é somente leitura: não clica em salvar/aplicar, reiniciar, restaurar, firmware, backup ou sair.

Depois, compacte a pasta `ont-capture/` e envie. Ela contém `index.json`, `pages/` (png, html, forms.json), `mirror/`, `har/session.har` e `api-log.jsonl`.

Atenção: as capturas incluem dados reais (MAC, S/N, SSID, senha do Wi-Fi). Não publique a pasta; no simulador eles serão trocados por valores fictícios.
