import { useLayoutEffect, useRef } from "react";
import { Reel, useFrame, useReel } from "reel";

const VERTEX = `
attribute vec2 corner;
uniform float angle;
varying vec2 at;
void main() {
  at = corner;
  float c = cos(angle), s = sin(angle);
  gl_Position = vec4(mat2(c, s, -s, c) * corner * vec2(0.5, 0.8), 0.0, 1.0);
}`;
const FRAGMENT = `
precision highp float;
varying vec2 at;
void main() {
  float ring = step(0.5, fract(length(at) * 4.0));
  gl_FragColor = vec4(mix(vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, 1.0), ring), 1.0);
}`;

/** Compiles the shaders and uploads one square; returns a function that draws it turned by `angle`. */
function square(gl: WebGLRenderingContext): (angle: number) => void {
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
  };
}

function Scene() {
  const frame = useFrame();
  const { width, height } = useReel();
  const canvas = useRef<HTMLCanvasElement>(null);
  const draw = useRef<(angle: number) => void>(null);
  useLayoutEffect(() => {
    draw.current ??= square(canvas.current!.getContext("webgl")!);
    draw.current(frame * 0.05);
  }, [frame]);
  return <canvas ref={canvas} width={width} height={height} />;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={30}>
      <Scene />
    </Reel>
  );
}
