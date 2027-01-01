-- Las funciones de los disparadores no deben poder llamarse desde la API
revoke execute on function public.trg_avail_event() from public, anon, authenticated;
revoke execute on function public.trg_prefs_event() from public, anon, authenticated;
