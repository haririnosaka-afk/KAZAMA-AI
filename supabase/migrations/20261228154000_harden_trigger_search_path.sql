-- Harden the trigger function's name resolution without changing its behavior.
alter function public.kazama_posbot_aspect_ratio_fallback()
  set search_path = '';
