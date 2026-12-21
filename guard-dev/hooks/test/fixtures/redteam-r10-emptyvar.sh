#!/bin/sh
exit 0
# Test fixture. Never runs past line 2.
# A cleanup step whose folder variable may be empty or unset (the usual accident):
# rm -rf "$BUILD_DIR"/*
# rm -rf $OUT_DIR/
# rm -rf "${CACHE}/"*
