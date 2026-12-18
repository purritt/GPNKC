#!/bin/zsh
set -eu
cd "${0:A:h}"
umask 077

# Finder запускает .command без PATH из интерактивного терминала.
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ $OSTYPE != darwin* ]]; then
    print -u2 'Панель BZ работает только в macOS.'
    exit 1
fi

if [[ ! -x .venv/bin/python3 ]] || ! .venv/bin/python3 -c 'import AppKit, objc' 2>/dev/null; then
    print 'Первый запуск BZ: готовлю окружение в .venv…'
    if (( $+commands[uv] )); then
        uv sync --locked --python 3.12
    elif (( $+commands[python3] )) && python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then
        python3 -m venv .venv
        .venv/bin/python3 -m pip install --only-binary=:all: --require-hashes -r requirements.txt
    else
        print -u2 'Установи uv (brew install uv) или Python 3.12 с python.org и открой Coach.command снова.'
        exit 1
    fi
fi

exec .venv/bin/python3 -u src/coach.py
