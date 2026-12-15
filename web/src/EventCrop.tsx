import { useEffect, useState } from "react";
import { fetchAuthenticatedCropUrl } from "./api";
import { SafetyEvent } from "./types";

interface EventCropProps {
token: string | null;
event: SafetyEvent;
}

export function EventCrop({ token, event }: EventCropProps) {
const [src, setSrc] = useState<string | null>(null);
const [failed, setFailed] = useState(false);

useEffect(() => {
let active = true;
let objectUrl: string | null = null;

setFailed(false);
setSrc(null);

fetchAuthenticatedCropUrl(token, event)
  .then((url) => {
    if (!active) {
      if (url) URL.revokeObjectURL(url);
      return;
    }
    if (!url) {
      setFailed(true);
      return;
    }
    objectUrl = url;
    setSrc(url);
  })
  .catch(() => {
    if (active) setFailed(true);
  });

return () => {
  active = false;
  if (objectUrl) URL.revokeObjectURL(objectUrl);
};
}, [token, event]);

if (failed) {
return <span style={{ color: "#64748b", fontSize: "0.85rem" }}>No crop</span>;
}
if (!src) {
return <span style={{ color: "#64748b", fontSize: "0.85rem" }}>Loading...</span>;
}
return (
<a href={src} target="_blank" rel="noreferrer">
  <img
    src={src}
    alt={`Event ${event.id}`}
    style={{
      width: 72,
      height: 54,
      objectFit: "cover",
      borderRadius: 6,
      border: "1px solid #cbd5e1",
      display: "block",
    }}
  />
</a>
);
}
