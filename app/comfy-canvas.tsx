import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Box, Button, IconButton, Paper, Stack, Tooltip, Typography } from "@mui/material";
import AdjustOutlined from "@mui/icons-material/AdjustOutlined";
import CenterFocusStrongOutlined from "@mui/icons-material/CenterFocusStrongOutlined";
import ZoomInOutlined from "@mui/icons-material/ZoomInOutlined";
import ZoomOutOutlined from "@mui/icons-material/ZoomOutOutlined";
import { inputPortNames, isLink, layoutGraph, nodeSpecs, type Graph, type Link, type Position } from "../shared/comfy-graph";

const width = 230;
const header = 46;
const row = 25;
const grid = 24;
const clampZoom = (zoom: number) => Math.max(0.15, Math.min(2, zoom));
const wire = (x: number, y: number, endX: number, endY: number) => {
  const bend = Math.max(45, Math.abs(endX - x) / 2);
  return `M ${x} ${y} C ${x + bend} ${y}, ${endX - bend} ${endY}, ${endX} ${endY}`;
};

type Props = {
  graph: Graph; positions: Record<string, Position>; selection: string;
  pending: Link | null; onPosition: (id: string, point: Position) => void; onSelect: (id: string) => void;
  onPending: (port: Link | null) => void; onConnect: (id: string, input: string) => void;
  onAutoLayout: () => void;
};

export function ComfyCanvas({ graph, positions, selection, pending, onPosition, onSelect, onPending, onConnect, onAutoLayout }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState<Position>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(0.7);
  const [pointer, setPointer] = useState<Position | null>(null);
  const drag = useRef<{ id?: string; start: Position; point: Position } | null>(null);
  const fallback = layoutGraph(graph);
  const pos = (id: string) => Object.hasOwn(positions, id) ? positions[id] : fallback[id];
  const ports = new Map(Object.entries(graph).map(([id, node]) => [id, inputPortNames(node)]));
  const connections = Object.entries(graph).flatMap(([id, node]) => ports.get(id)!
    .flatMap((input, index) => {
      const from = node.inputs[input];
      return isLink(from) && Object.hasOwn(graph, from[0]) ? [{ id, input, index, from }] : [];
    }));
  const outputCount = (id: string) => Math.max(0, nodeSpecs[graph[id].class_type]?.outputs?.length ?? 0,
    ...connections.filter(({ from }) => from[0] === id).map(({ from }) => from[1] + 1));

  function fit() {
    const element = viewport.current;
    const points = Object.keys(graph).map(pos);
    if (!element || !points.length) return;
    const minX = Math.min(...points.map(p => p.x));
    const minY = Math.min(...points.map(p => p.y));
    const maxX = Math.max(...points.map(p => p.x)) + width;
    const maxY = Math.max(...Object.keys(graph).map(id => pos(id).y + header + row *
      Math.max(1, ports.get(id)!.length, outputCount(id)) + 16));
    const nextZoom = clampZoom(Math.min(1, (element.clientWidth - 36) / (maxX - minX), (element.clientHeight - 36) / (maxY - minY)));
    setZoom(nextZoom);
    setOffset({ x: 18 - nextZoom * minX, y: 18 - nextZoom * minY });
  }

  useEffect(() => { fit(); }, []);

  function changeZoom(factor: number) {
    const element = viewport.current;
    if (!element) return;
    const next = clampZoom(zoom * factor);
    const x = element.clientWidth / 2, y = element.clientHeight / 2;
    setOffset({ x: x - (x - offset.x) * next / zoom, y: y - (y - offset.y) * next / zoom });
    setZoom(next);
  }

  function start(event: PointerEvent, id?: string) {
    if (event.button !== 0) return;
    event.stopPropagation();
    if (id) onSelect(id);
    else onPending(null);
    drag.current = { id, start: { x: event.clientX, y: event.clientY }, point: id ? pos(id) : offset };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent) {
    const current = drag.current;
    if (current) {
      const scale = current.id ? zoom : 1;
      const point = { x: current.point.x + (event.clientX - current.start.x) / scale,
        y: current.point.y + (event.clientY - current.start.y) / scale };
      if (current.id) onPosition(current.id, point);
      else setOffset(point);
    }
    if (pending && viewport.current) {
      const rect = viewport.current.getBoundingClientRect();
      setPointer({ x: (event.clientX - rect.left - offset.x) / zoom, y: (event.clientY - rect.top - offset.y) / zoom });
    }
  }

  function stop() { drag.current = null; }
  const portY = (id: string, index: number) => pos(id).y + header + row * (index + 0.5);
  const activeSource = pending && Object.hasOwn(graph, pending[0]) ? pending : null;
  const portSx = { minWidth: 0, width: 27, height: row, padding: 0, "& svg": { fontSize: 15 } };

  return <Paper variant="outlined" sx={{ overflow: "hidden", minWidth: 0 }}>
    <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", p: 0.75, flexWrap: "wrap" }}>
      <Tooltip title="Zoom out"><IconButton aria-label="Zoom out" onClick={() => changeZoom(0.8)}><ZoomOutOutlined /></IconButton></Tooltip>
      <Typography variant="caption">{Math.round(zoom * 100)}%</Typography>
      <Tooltip title="Zoom in"><IconButton aria-label="Zoom in" onClick={() => changeZoom(1.25)}><ZoomInOutlined /></IconButton></Tooltip>
      <Tooltip title="Fit graph"><IconButton aria-label="Fit graph" onClick={fit}><CenterFocusStrongOutlined /></IconButton></Tooltip>
      <Button size="small" onClick={onAutoLayout}>Auto-layout</Button>
      <Typography variant="caption" color="text.secondary">Drag empty space to pan · link output to input</Typography>
    </Stack>
    <Box ref={viewport} onPointerDown={event => start(event)} onPointerMove={move} onPointerUp={stop}
      onPointerCancel={stop} sx={{
        height: { xs: 430, md: 540 }, position: "relative", overflow: "hidden", touchAction: "none", cursor: "grab",
        userSelect: "none", bgcolor: "#151b28", backgroundImage: "radial-gradient(#41506a 1px, transparent 1px)",
        backgroundSize: `${grid * zoom}px ${grid * zoom}px`, backgroundPosition: `${offset.x}px ${offset.y}px`,
      }}>
      <Box sx={{ position: "absolute", transformOrigin: "0 0", transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }}>
        <svg width="1" height="1" aria-hidden="true" style={{ position: "absolute", overflow: "visible", pointerEvents: "none" }}>
          {connections.map(({ id, input, index, from }) =>
            <path key={JSON.stringify([id, input])} d={wire(pos(from[0]).x + width - 13, portY(from[0], from[1]), pos(id).x + 13, portY(id, index))}
              fill="none" stroke="#a998fb" strokeWidth="2.5" />)}
          {activeSource && pointer && <path d={wire(pos(activeSource[0]).x + width - 13, portY(activeSource[0], activeSource[1]), pointer.x, pointer.y)}
            fill="none" stroke="#bdeaff" strokeWidth="2.5" strokeDasharray="5 4" />}
        </svg>
        {Object.entries(graph).map(([id, node]) => <Paper key={id} variant="outlined" onPointerDown={event => event.stopPropagation()}
          sx={{ position: "absolute", width, left: pos(id).x, top: pos(id).y, cursor: "default",
            bgcolor: "rgba(26,32,49,.94)", color: "#f5f4ff", borderColor: id === selection ? "#c5b4ff" : "#69758d", borderRadius: 2 }}>
          <Box component="button" type="button" onClick={() => onSelect(id)} onPointerDown={event => start(event, id)}
            sx={{ all: "unset", boxSizing: "border-box", display: "flex", alignItems: "center", gap: 1, width: "100%",
              height: header - 1, px: 1.3, cursor: "move", bgcolor: id === selection ? "#504098" : "#303954",
              borderRadius: "6px 6px 0 0", "&:focus-visible": { outline: "2px solid white" } }}>
            <Typography variant="caption" color="#d2c7ff">#{id}</Typography>
            <Typography variant="subtitle2" noWrap>{node._meta?.title || node.class_type}</Typography>
          </Box>
          <Stack direction="row" sx={{ justifyContent: "space-between", minHeight: 30, pb: 1 }}>
            <Box sx={{ minWidth: 0, maxWidth: "68%" }}>
              {ports.get(id)!.map(name => <Stack key={name} direction="row" sx={{ alignItems: "center", height: row }}>
                <IconButton aria-label={`${node.class_type} #${id} input ${name}`} title={name}
                  onPointerUp={() => onConnect(id, name)} onClick={event => { if (event.detail === 0) onConnect(id, name); else onSelect(id); }}
                  sx={{ ...portSx, color: isLink(node.inputs[name]) ? "#aa9af9" : "#93a3bd" }}><AdjustOutlined /></IconButton>
                <Typography variant="caption" noWrap>{name}</Typography>
              </Stack>)}
            </Box>
            <Box sx={{ minWidth: 0 }}>
              {Array.from({ length: outputCount(id) }, (_, index) => {
                const name = nodeSpecs[node.class_type]?.outputs?.[index] ?? `Out ${index + 1}`;
                return <Stack key={index} direction="row" sx={{ justifyContent: "end", alignItems: "center", height: row }}>
                  <Typography variant="caption" noWrap>{name}</Typography>
                  <IconButton aria-label={`${node.class_type} #${id} output ${name}`} title={name}
                    onPointerDown={() => { setPointer(null); onPending([id, index]); }}
                    onClick={event => { if (event.detail === 0) { setPointer(null); onPending([id, index]); } }}
                    sx={{ ...portSx, color: pending?.[0] === id && pending[1] === index ? "#bdeaff" : "#aa9af9" }}><AdjustOutlined /></IconButton>
                </Stack>;
              })}
            </Box>
          </Stack>
        </Paper>)}
      </Box>
    </Box>
  </Paper>;
}
