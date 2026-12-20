import { useEffect, useState } from "react";
import { Alert, MenuItem, TextField } from "@mui/material";
import { api, message } from "./api";

export function ProductPicker({ value, setValue }: { value: string; setValue: (id: string) => void }) {
  const [products, setProducts] = useState<{ id: string; title: string }[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ campaigns: { id: string; title: string }[] }>("/campaigns").then(({ campaigns }) => {
      if (!active) return;
      setProducts(campaigns);
      setValue((campaigns[0]?.id ?? ""));
    }).catch((error) => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [setValue]);
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!products) return null;
  if (!products.length) return <Alert severity="info">Create a campaign to get started.</Alert>;
  return <TextField select label="Product campaign" value={value} onChange={(e) => setValue(e.target.value)} fullWidth>
    {products.map((product) => <MenuItem key={product.id} value={product.id}>{product.title}</MenuItem>)}
  </TextField>;
}
