#!/bin/bash
# Assemble AlNokhba_System_Showcase.mp4 — Ken Burns scenes + caption overlays + xfade + music
set -e
V=/home/z/my-project/scripts/showcase/video
cd "$V"
FPS=30

# Scene durations (seconds): intro 7, features 8x7, close 8
declare -A DUR=( [s1_intro]=7 [s2_dashboard]=8 [s3_groups]=8 [s4_wallet]=8
                 [s5_portal]=8 [s6_mobile]=8 [s7_register]=8 [s8_backup]=8 [s9_close]=8 )

motion() {
  local id=$1 frames=$2
  case $id in
    s1_intro|s9_close)
      echo "zoompan=z='min(1+0.00012*on,1.05)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1920x1080:fps=${FPS}" ;;
    s2_dashboard|s4_wallet|s6_mobile|s8_backup)
      echo "zoompan=z='min(1+0.00026*on,1.075)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)+((on/${frames})*18)':d=${frames}:s=1920x1080:fps=${FPS}" ;;
    *)
      echo "zoompan=z='max(1.075-0.00026*on,1.0)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)-((on/${frames})*18)':d=${frames}:s=1920x1080:fps=${FPS}" ;;
  esac
}

SCENES="s1_intro s2_dashboard s3_groups s4_wallet s5_portal s6_mobile s7_register s8_backup s9_close"

# 1) Render scenes. Background = single image; zoompan generates all frames (no infinite loop).
for id in $SCENES; do
  d=${DUR[$id]}; frames=$(( d * FPS ))
  if [ -f "cap/${id}.png" ]; then
    ffmpeg -y -v error -i "bg/${id}.png" -loop 1 -framerate $FPS -i "cap/${id}.png" \
      -filter_complex "[0:v]$(motion $id $frames)[bg];[bg][1:v]overlay=0:0:shortest=1,format=yuv420p" \
      -r $FPS -c:v libx264 -preset veryfast -crf 19 "scenes/${id}.mp4"
  else
    ffmpeg -y -v error -i "bg/${id}.png" \
      -vf "$(motion $id $frames),format=yuv420p" \
      -r $FPS -c:v libx264 -preset veryfast -crf 19 "scenes/${id}.mp4"
  fi
  echo "scene ${id} done (${d}s)"
done

# 2) Chain xfades (0.6s): offset_i = cumulative duration - i*0.6
X=0.6
ffmpeg -y -v error \
  -i scenes/s1_intro.mp4 -i scenes/s2_dashboard.mp4 -i scenes/s3_groups.mp4 \
  -i scenes/s4_wallet.mp4 -i scenes/s5_portal.mp4 -i scenes/s6_mobile.mp4 \
  -i scenes/s7_register.mp4 -i scenes/s8_backup.mp4 -i scenes/s9_close.mp4 \
  -filter_complex "\
[0:v][1:v]xfade=transition=fade:duration=${X}:offset=6.4[v1];\
[v1][2:v]xfade=transition=fade:duration=${X}:offset=13.8[v2];\
[v2][3:v]xfade=transition=fade:duration=${X}:offset=21.2[v3];\
[v3][4:v]xfade=transition=fade:duration=${X}:offset=28.6[v4];\
[v4][5:v]xfade=transition=fade:duration=${X}:offset=36.0[v5];\
[v5][6:v]xfade=transition=fade:duration=${X}:offset=43.4[v6];\
[v6][7:v]xfade=transition=fade:duration=${X}:offset=50.8[v7];\
[v7][8:v]xfade=transition=fade:duration=${X}:offset=58.2[vout]" \
  -map "[vout]" -r $FPS -c:v libx264 -preset veryfast -crf 19 -pix_fmt yuv420p video_silent.mp4
echo "xfade pass done"

# 3) Mix music under video
TOTAL=$(ffprobe -v error -show_entries format=duration -of csv=p=0 video_silent.mp4)
FADE_ST=$(python3 -c "print(max(0, float('$TOTAL')-4))")
ffmpeg -y -v error -i video_silent.mp4 -i music.wav \
  -filter_complex "[1:a]atrim=0:${TOTAL},volume=0.42,afade=t=in:st=0:d=2.5,afade=t=out:st=${FADE_ST}:d=4[a]" \
  -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k -movflags +faststart \
  AlNokhba_System_Showcase.mp4

echo "FINAL duration: $(ffprobe -v error -show_entries format=duration -of csv=p=0 AlNokhba_System_Showcase.mp4)s"
