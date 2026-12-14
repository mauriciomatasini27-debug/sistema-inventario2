# Hooks de Git versionados

Activar en tu copia local:

```bash
git config core.hooksPath .githooks
```

- `pre-commit`: bloquea commits directos a `main` (salvo `ALLOW_MAIN_COMMIT=1`) y corre `node scripts/check-comment-ids.mjs` + `npm run check:arch`.
