#!/usr/bin/env bash
# Mi consumo eléctrico v2.0 — todo el git de los flujos de trabajo está aquí (el recolector no hace git).
#
#   datos.sh preparar <carpeta>             Deja en <carpeta> la rama `datos` (la crea huérfana y vacía la primera vez).
#   datos.sh guardar  <carpeta> <mensaje>   Commit y push de la rama `datos` solo si hay cambios, con reintentos.
#   datos.sh semanal  <archivo> <mensaje>   Commit y push de un único archivo en la rama principal (latido semanal).
#
# Se ejecuta dentro del checkout de la rama principal que deja actions/checkout (con sus credenciales).
# Los mensajes de commit son genéricos: nunca llevan datos.
set -euo pipefail

RAMA_DATOS="datos"

# Credenciales: los flujos hacen el checkout SIN guardar credenciales (persist-credentials: false) y este guion
# las pasa a git por variables de entorno, solo para el servidor de GitHub. El token nunca va en la línea de
# órdenes ni se imprime. Sin GITHUB_TOKEN (pruebas locales) no se configura nada.
if [ -n "${GITHUB_TOKEN:-}" ]; then
  servidor="${GITHUB_SERVER_URL:-https://github.com}"
  export GIT_CONFIG_COUNT=1
  export GIT_CONFIG_KEY_0="http.${servidor}/.extraheader"
  GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GITHUB_TOKEN" | base64 | tr -d '\n')"
  export GIT_CONFIG_VALUE_0
fi
export GIT_TERMINAL_PROMPT=0
AUTOR=(-c "user.name=recolector" -c "user.email=recolector@users.noreply.github.com")

preparar() {
  local dir="$1" codigo=0
  git ls-remote --exit-code --heads origin "$RAMA_DATOS" >/dev/null 2>&1 || codigo=$?
  if [ "$codigo" -eq 0 ]; then
    git fetch --quiet --no-tags --depth=1 origin "+refs/heads/$RAMA_DATOS:refs/remotes/origin/$RAMA_DATOS"
    git worktree add --quiet --force -B "$RAMA_DATOS" "$dir" "origin/$RAMA_DATOS"
    echo "rama de datos lista"
  elif [ "$codigo" -eq 2 ]; then
    # Primera corrida: la rama no existe. Se crea huérfana (sin historia ni archivos de la rama principal).
    git worktree add --quiet --detach "$dir" HEAD
    git -C "$dir" checkout --quiet --orphan "$RAMA_DATOS"
    git -C "$dir" rm -rf --quiet --ignore-unmatch . >/dev/null
    git -C "$dir" clean -fdxq
    echo "rama de datos nueva (primera corrida)"
  else
    echo "no se pudo consultar el repositorio para preparar la rama de datos"
    exit 1
  fi
}

# Empuja HEAD a la rama indicada; si el remoto se adelantó, trae lo nuevo, reordena encima (ante un choque en un
# mismo archivo gana la versión de esta corrida, que es la más reciente) y vuelve a intentarlo.
empujar() {
  local rama="$1" intento
  for intento in 1 2 3 4; do
    if git push --quiet origin "HEAD:refs/heads/$rama" 2>/dev/null; then
      return 0
    fi
    echo "el push no entró (intento $intento de 4)"
    [ "$intento" -eq 4 ] && break
    sleep "$((intento * 2))"
    if git fetch --quiet --no-tags origin "+refs/heads/$rama:refs/remotes/origin/$rama" 2>/dev/null; then
      if ! git "${AUTOR[@]}" rebase --quiet -X theirs "origin/$rama" >/dev/null 2>&1; then
        git rebase --abort >/dev/null 2>&1 || true
        echo "no se pudo reordenar sobre lo nuevo del repositorio"
      fi
    fi
  done
  return 1
}

guardar() {
  local dir="$1" mensaje="$2"
  cd "$dir"
  find . -name '*.tmp' -type f -not -path './.git/*' -delete
  git add -A .
  if git diff --cached --quiet; then
    echo "sin cambios que guardar"
    return 0
  fi
  git "${AUTOR[@]}" commit --quiet -m "$mensaje"
  if empujar "$RAMA_DATOS"; then
    echo "datos guardados"
  else
    echo "no se pudieron guardar los datos en el repositorio"
    exit 1
  fi
}

semanal() {
  local archivo="$1" mensaje="$2" rama="${GITHUB_REF_NAME:-main}"
  if [ ! -f "$archivo" ]; then
    echo "sin latido semanal que guardar"
    return 0
  fi
  git add -- "$archivo"
  if git diff --cached --quiet -- "$archivo"; then
    echo "latido semanal sin cambios"
    return 0
  fi
  git "${AUTOR[@]}" commit --quiet -m "$mensaje" -- "$archivo"
  if empujar "$rama"; then
    echo "latido semanal guardado"
  else
    # No es grave: el archivo sigue viejo y se reintenta en la próxima corrida del vigilante.
    echo "no se pudo guardar el latido semanal; se reintentará"
  fi
}

case "${1:-}" in
  preparar) [ "$#" -eq 2 ] || { echo "uso: datos.sh preparar <carpeta>"; exit 2; }; preparar "$2" ;;
  guardar)  [ "$#" -eq 3 ] || { echo "uso: datos.sh guardar <carpeta> <mensaje>"; exit 2; }; guardar "$2" "$3" ;;
  semanal)  [ "$#" -eq 3 ] || { echo "uso: datos.sh semanal <archivo> <mensaje>"; exit 2; }; semanal "$2" "$3" ;;
  *) echo "uso: datos.sh preparar|guardar|semanal …"; exit 2 ;;
esac
