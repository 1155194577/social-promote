import { useEffect, useState } from "react";
import { Alert, Button, MenuItem, Stack, TextField } from "@mui/material";
import { api, message } from "./api";

type Page = { campaigns: { id: string; title: string }[]; next: string | null };

export function ProductPicker({ value, setValue }: { value: string; setValue: (id: string) => void }) {
  const [page, setPage] = useState<Page>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<Page>("/campaigns/options").then((result) => {
      if (!active) return;
      setPage(result);
      setValue(result.campaigns[0]?.id ?? "");
    }).catch((error) => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [setValue]);
  async function loadMore() {
    if (!page?.next) return;
    setLoading(true);
    setError("");
    try {
      const result = await api<Page>(`/campaigns/options?after=${encodeURIComponent(page.next)}`);
      setPage({ campaigns: [...page.campaigns, ...result.campaigns], next: result.next });
    } catch (error) { setError(message(error)); }
    finally { setLoading(false); }
  }
  return <Stack spacing={1} alignItems="flex-start">
    {error && <Alert severity="error">{error}</Alert>}
    {page && (page.campaigns.length === 0 ? <Alert severity="info">Create a campaign to get started.</Alert>
      : <TextField select label="Product campaign" value={value} onChange={(e) => setValue(e.target.value)} fullWidth>
        {page.campaigns.map((product) => <MenuItem key={product.id} value={product.id}>{product.title}</MenuItem>)}
      </TextField>)}
    {page?.next && <Button disabled={loading} onClick={loadMore}>Load older campaigns</Button>}
  </Stack>;
}
