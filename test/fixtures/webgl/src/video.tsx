import { useLayoutEffect, useRef } from "react";
import { Reel, useFrame, useReel } from "reel";

// Buffer pixels per CSS pixel, for the 2× capture: `devicePixelRatio` stays 1 at any capture scale.
const RATIO = 2;

const VERTEX = `#version 300 es
in vec2 corner;
uniform float angle;
out vec2 at;
void main() {
  at = corner;
  float c = cos(angle), s = sin(angle);
  gl_Position = vec4(mat2(c, s, -s, c) * corner * vec2(0.5, 0.8), 0.0, 1.0);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 at;
out vec4 colour;
void main() {
  float ring = step(0.5, fract(length(at) * 4.0));
  colour = vec4(mix(vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, 1.0), ring), 1.0);
}`;

/** Compiles the shaders and uploads one square; returns a function that draws it turned by `angle`. */
function square(gl: WebGL2RenderingContext): (angle: number) => void {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const angleAt = gl.getUniformLocation(program, "angle");
  return (angle) => {
    gl.clearColor(0, 1, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(angleAt, angle);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // One white pixel of the buffer, which shows whether a capture enlarged it.
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.SCISSOR_TEST);
  };
}

function Scene() {
  const frame = useFrame();
  const { width, height } = useReel();
  const canvas = useRef<HTMLCanvasElement>(null);
  const draw = useRef<(angle: number) => void>(null);
  useLayoutEffect(() => {
    draw.current ??= square(canvas.current!.getContext("webgl2")!);
    draw.current(frame * 0.05);
  }, [frame]);
  return (
    <canvas
      ref={canvas}
      width={width * RATIO}
      height={height * RATIO}
      style={{ width, height, display: "block" }}
    />
  );
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={30}>
      <Scene />
    </Reel>
  );
}
