# Build environment used in the cloud container (FFmpeg 8, Clang 19 wrapper, wgpu-native).
export PATH=/root/.local/opt/ffmpeg8/bin:/root/.local/bin:$PATH
export PKG_CONFIG_PATH=/root/.local/opt/ffmpeg8/lib/pkgconfig
export LD_LIBRARY_PATH=/root/.local/opt/ffmpeg8/lib
export BLOOD_CC=bscc
