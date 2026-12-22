#!/bin/sh
# Linux の mingw-w64 でビルドする
set -e
x86_64-w64-mingw32-windres app.rc app_res.o
x86_64-w64-mingw32-gcc -O2 -Wall -Wno-misleading-indentation -municode -mwindows -static -s -o "$1" main.c miniz.c app_res.o -lcomctl32 -lcomdlg32 -lgdi32 -lshell32
rm app_res.o
