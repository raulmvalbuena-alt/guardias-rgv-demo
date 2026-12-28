-- Criterio del motor cuando no hay horas para todos (lo elige RGV en la evaluación de la propuesta)
alter table periods add column if not exists priority text not null default 'equidad'
  check (priority in ('equidad', 'todos'));
