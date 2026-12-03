import { useEffect, useMemo, useRef, useState } from 'react';
import type { ActaSyncInput, ActaSyncResult, CedulaMesaDTO, ColumnaCedulaDTO, LecturaActaDTO, ResultadoInput, UsuarioDTO } from '@erm2026/shared';
import { ELECCION } from '@erm2026/shared';
import { apiFetch, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { comprimirImagen } from '../lib/imagen';
import { IconCamera, IconClose } from '../components/Icons';
import { ModalDetalleActa } from './ActasRecibidas';
import Paginador, { usePaginacion } from '../components/Paginador';

interface MesaFila {
  id: string;
  codigo: string;
  localVotacion: string;
  localVotacionId?: string;
  distrito: string;
  provincia: string;
  electores: number;
  personeroId: string | null;
  personeroNombre: string | null;
  actasRegistradas: number;
  actasEsperadas: number;
}

interface GeoProvincia {
  nombre: string;
  distritos: { nombre: string; capitalDeProvincia: boolean }[];
}

const ESTADO_LABEL: Record<string, string> = {
  SIN_REGISTRAR: 'Sin registrar',
  ENVIADA: 'Enviada',
  VALIDADA: 'Validada',
  OBSERVADA: 'Observada',
};

function tituloCorto(cargo: string): string {
  switch (cargo) {
    case 'GOBERNADOR_REGIONAL':
      return 'Gobernador regional';
    case 'CONSEJERO_REGIONAL':
      return 'Consejero regional';
    case 'ALCALDE_PROVINCIAL':
      return 'Alcalde provincial';
    case 'ALCALDE_DISTRITAL':
      return 'Alcalde distrital';
    default:
      return cargo;
  }
}

// modo "coordinador": lista todas las mesas de sus personeros agrupadas por
// local (colegio), con botones por mesa para foto (IA), galería o digitar a mano.
export default function LlenarActas({ modo }: { modo?: 'coordinador' } = {}) {
  const esCoordinador = modo === 'coordinador';
  const [busqueda, setBusqueda] = useState('');
  const [geo, setGeo] = useState<GeoProvincia[]>([]);
  const [provinciaFiltro, setProvinciaFiltro] = useState('');
  const [distritoFiltro, setDistritoFiltro] = useState('');
  const [mesas, setMesas] = useState<MesaFila[] | null>(null);
  const [personeros, setPersoneros] = useState<UsuarioDTO[]>([]);
  const [mesaSeleccionada, setMesaSeleccionada] = useState<MesaFila | null>(null);
  const [cedula, setCedula] = useState<CedulaMesaDTO | null>(null);
  const [columnaActiva, setColumnaActiva] = useState<ColumnaCedulaDTO | null>(null);
  const [mensaje, setMensaje] = useState<{ tipo: 'exito' | 'error' | 'info'; texto: string } | null>(null);
  const [lecturaInicial, setLecturaInicial] = useState<{ foto: string; lectura: LecturaActaDTO } | null>(null);
  const [leyendoFoto, setLeyendoFoto] = useState<string | null>(null);
  const fotoRef = useRef<HTMLInputElement>(null);
  const galeriaRef = useRef<HTMLInputElement>(null);
  // Mesa elegida al tocar "Foto" o "Galería" en una fila (modo coordinador).
  const mesaObjetivo = useRef<MesaFila | null>(null);
  const [leyendoMesaId, setLeyendoMesaId] = useState<string | null>(null);
  // Si el administrador desactivó la lectura con IA (Configuración), se ocultan sus botones.
  const [lectorDisponible, setLectorDisponible] = useState(false);

  useEffect(() => {
    apiFetch<GeoProvincia[]>('/api/locales/geo').then(setGeo).catch(() => {});
    apiFetch<UsuarioDTO[]>('/api/usuarios?rol=PERSONERO&estado=activo').then(setPersoneros).catch(() => {});
    apiFetch<{ disponible: boolean }>('/api/actas/lector-estado')
      .then((r) => setLectorDisponible(r.disponible))
      .catch(() => {});
  }, []);

  const distritosDisponibles = geo.find((p) => p.nombre === provinciaFiltro)?.distritos ?? [];
  const hayFiltro = busqueda.trim().length >= 2 || provinciaFiltro !== '' || distritoFiltro !== '';

  async function buscarMesas() {
    if (esCoordinador) {
      try {
        const data = await apiFetch<{ items: MesaFila[] }>('/api/mesas?coordinadas=true&limit=2000');
        setMesas(data.items);
      } catch (e) {
        setMensaje({ tipo: 'error', texto: e instanceof ApiError ? e.message : 'No se pudieron cargar tus mesas' });
      }
      return;
    }
    if (!hayFiltro) {
      setMesas(null);
      return;
    }
    const params = new URLSearchParams({ limit: '1000' });
    if (busqueda.trim().length >= 2) params.set('search', busqueda.trim());
    if (provinciaFiltro) params.set('provincia', provinciaFiltro);
    if (distritoFiltro) params.set('distrito', distritoFiltro);
    try {
      const data = await apiFetch<{ items: MesaFila[] }>(`/api/mesas?${params.toString()}`);
      setMesas(data.items);
    } catch (e) {
      setMensaje({ tipo: 'error', texto: e instanceof ApiError ? e.message : 'No se pudo buscar mesas' });
    }
  }

  useEffect(() => {
    if (esCoordinador) return; // carga una vez; el buscador filtra en el navegador
    const t = setTimeout(buscarMesas, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busqueda, provinciaFiltro, distritoFiltro]);

  useEffect(() => {
    if (esCoordinador) buscarMesas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [esCoordinador]);

  // Modo coordinador: filtro local y agrupación por local de votación (colegio).
  const gruposPorLocal = useMemo(() => {
    if (!esCoordinador || !mesas) return [];
    const q = busqueda.trim().toLowerCase();
    const filtradas = q
      ? mesas.filter(
          (m) =>
            m.codigo.includes(q) ||
            m.localVotacion.toLowerCase().includes(q) ||
            (m.personeroNombre ?? '').toLowerCase().includes(q),
        )
      : mesas;
    const mapa = new Map<string, { local: string; distrito: string; provincia: string; mesas: MesaFila[] }>();
    for (const m of filtradas) {
      const clave = m.localVotacionId ?? `${m.localVotacion}|${m.distrito}`;
      if (!mapa.has(clave)) mapa.set(clave, { local: m.localVotacion, distrito: m.distrito, provincia: m.provincia, mesas: [] });
      mapa.get(clave)!.mesas.push(m);
    }
    return [...mapa.values()].sort((a, b) => a.local.localeCompare(b.local));
  }, [esCoordinador, mesas, busqueda]);

  function fotoParaMesa(m: MesaFila, desdeGaleria: boolean) {
    mesaObjetivo.current = m;
    (desdeGaleria ? galeriaRef : fotoRef).current?.click();
  }

  // "Ingresar a mano": si la mesa tiene un solo cargo pendiente, abre directo el formulario.
  async function manualParaMesa(m: MesaFila) {
    await abrirMesa(m, true);
  }

  async function abrirMesa(mesa: MesaFila, directo = false) {
    setMesaSeleccionada(mesa);
    setCedula(null);
    try {
      const ced = await apiFetch<CedulaMesaDTO>(`/api/mesas/${mesa.id}/cedula`);
      setCedula(ced);
      const pendientes = ced.columnas.filter((c) => c.estado === 'SIN_REGISTRAR');
      if (directo && pendientes.length === 1) setColumnaActiva(pendientes[0]);
    } catch (e) {
      setMensaje({ tipo: 'error', texto: e instanceof ApiError ? e.message : 'No se pudo cargar la cédula de esta mesa' });
      setMesaSeleccionada(null);
    }
  }

  function cerrarMesa() {
    setMesaSeleccionada(null);
    setCedula(null);
    setColumnaActiva(null);
    setLecturaInicial(null);
  }

  // "Leer acta con foto": la IA lee el número de mesa y los votos, y se abre el
  // formulario de esa mesa ya prellenado para que el coordinador lo revise.
  async function leerActaConFoto(e: React.ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    const objetivo = mesaObjetivo.current;
    mesaObjetivo.current = null;
    if (!archivo) return;
    setMensaje(null);
    setLeyendoMesaId(objetivo?.id ?? null);
    try {
      setLeyendoFoto('Comprimiendo la foto…');
      const foto = await comprimirImagen(archivo);
      setLeyendoFoto('Leyendo el acta con IA…');
      const lectura = await apiFetch<LecturaActaDTO>('/api/actas/leer', {
        method: 'POST',
        body: JSON.stringify({ fotoBase64: foto, mesaId: objetivo?.id }),
      });
      if (!lectura.mesaId || !lectura.mesaCodigo || !lectura.cargo) {
        setMensaje({
          tipo: 'error',
          texto: `No se reconoció la mesa${lectura.mesaCodigoLeido ? ` ${lectura.mesaCodigoLeido}` : ''} en el padrón. Búscala abajo y sube la foto desde su formulario.`,
        });
        return;
      }
      const fila =
        objetivo && objetivo.id === lectura.mesaId
          ? objetivo
          : (await apiFetch<{ items: MesaFila[] }>(`/api/mesas?search=${encodeURIComponent(lectura.mesaCodigo)}&limit=20`)).items.find(
              (m) => m.id === lectura.mesaId,
            );
      if (!fila) {
        setMensaje({ tipo: 'error', texto: `La mesa ${lectura.mesaCodigo} no está en tu ámbito.` });
        return;
      }
      const ced = await apiFetch<CedulaMesaDTO>(`/api/mesas/${fila.id}/cedula`);
      const col = ced.columnas.find((c) => c.cargo === lectura.cargo);
      setMesaSeleccionada(fila);
      setCedula(ced);
      if (!col) return;
      if (col.estado !== 'SIN_REGISTRAR') {
        setMensaje({ tipo: 'info', texto: `La mesa ${ced.mesaCodigo} ya tiene registrada el acta de ${tituloCorto(col.cargo)}.` });
        setColumnaActiva(col);
        return;
      }
      setLecturaInicial({ foto, lectura });
      setColumnaActiva(col);
    } catch (err) {
      setMensaje({ tipo: 'error', texto: err instanceof ApiError ? err.message : 'No se pudo leer la foto (¿sin conexión?).' });
    } finally {
      setLeyendoFoto(null);
      setLeyendoMesaId(null);
    }
  }

  async function alGuardar(texto: string) {
    setColumnaActiva(null);
    setLecturaInicial(null);
    setMensaje({ tipo: 'exito', texto });
    if (mesaSeleccionada) await abrirMesa(mesaSeleccionada);
    buscarMesas();
  }

  const columnaYaEnviada = columnaActiva && columnaActiva.estado !== 'SIN_REGISTRAR';

  const pagMesas = usePaginacion(mesas);
  const pagGrupos = usePaginacion(gruposPorLocal, 8);
  return (
    <div>
      <div className="page-header">
        <div>
          <h2>{esCoordinador ? 'Mesas y actas' : 'Llenar actas'}</h2>
          <p>
            {esCoordinador
              ? 'Las mesas de tus personeros, por colegio. Toma o sube la foto del acta para que la lea la IA, o ingrésala a mano.'
              : 'Registra desde el panel el acta de una mesa (por ejemplo, la que un personero reporta por teléfono o foto).'}
          </p>
        </div>
        {lectorDisponible && !esCoordinador && (
          <div className="acciones-header">
            <button className="btn" onClick={() => fotoRef.current?.click()} disabled={!!leyendoFoto}>
              <IconCamera /> {leyendoFoto ?? 'Leer acta con foto'}
            </button>
            <button className="btn secundario" onClick={() => galeriaRef.current?.click()} disabled={!!leyendoFoto}>
              Elegir imagen de galería
            </button>
          </div>
        )}
        <input ref={fotoRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={leerActaConFoto} />
        <input ref={galeriaRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={leerActaConFoto} />
      </div>

      {mensaje && <div className={`mensaje ${mensaje.tipo}`}>{mensaje.texto}</div>}

      {esCoordinador && (
        <div className="card">
          <div className="toolbar">
            <div className="buscador">
              <input placeholder="Buscar mesa, colegio o personero" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
            </div>
          </div>
          {!mesas && <div className="vacio">Cargando tus mesas…</div>}
          {mesas && mesas.length === 0 && (
            <div className="vacio">Todavía no tienes mesas: el administrador debe asignar mesas a tus personeros.</div>
          )}
          {mesas && mesas.length > 0 && gruposPorLocal.length === 0 && <div className="vacio">Sin resultados.</div>}
          {pagGrupos.visibles.map((g) => {
            const completas = g.mesas.filter((m) => m.actasRegistradas >= m.actasEsperadas).length;
            return (
              <div key={g.local + g.distrito} className="grupo-local">
                <div className="grupo-local-header">
                  <div>
                    <strong>{g.local}</strong>
                    <div className="subtexto">
                      {g.distrito}, {g.provincia}
                    </div>
                  </div>
                  <span className="grupo-local-avance">
                    {completas} de {g.mesas.length} mesas con acta
                  </span>
                </div>
                {g.mesas.map((m) => {
                  const completa = m.actasRegistradas >= m.actasEsperadas;
                  const leyendoEsta = leyendoMesaId === m.id;
                  return (
                    <div key={m.id} className={`fila-mesa-coord ${completa ? 'completa' : ''}`}>
                      <div className="fila-mesa-info">
                        <strong>Mesa {m.codigo}</strong>
                        <span className="subtexto">Personero: {m.personeroNombre ?? '—'}</span>
                        <span className={`badge-estado ${completa ? 'ENVIADA' : 'SIN_REGISTRAR'}`}>
                          {completa ? 'Acta enviada' : `${m.actasRegistradas} de ${m.actasEsperadas} actas`}
                        </span>
                      </div>
                      <div className="fila-mesa-acciones">
                        {completa ? (
                          <button className="btn pequeno secundario" onClick={() => abrirMesa(m)}>
                            Ver acta
                          </button>
                        ) : (
                          <>
                            {lectorDisponible && (
                              <>
                                <button className="btn pequeno" onClick={() => fotoParaMesa(m, false)} disabled={!!leyendoFoto}>
                                  <IconCamera /> {leyendoEsta ? leyendoFoto : 'Tomar foto'}
                                </button>
                                <button className="btn pequeno secundario" onClick={() => fotoParaMesa(m, true)} disabled={!!leyendoFoto}>
                                  Subir imagen
                                </button>
                              </>
                            )}
                            <button className="btn pequeno secundario" onClick={() => manualParaMesa(m)} disabled={!!leyendoFoto}>
                              Ingresar a mano
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
          <Paginador {...pagGrupos} />
        </div>
      )}

      {!esCoordinador && (
      <div className="card">
        <div className="toolbar">
          <div className="buscador">
            <input placeholder="Buscar por número de mesa o local" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} autoFocus />
          </div>
          <select value={ELECCION.regionMayus} disabled title="Por ahora solo se cubre esta región">
            <option value={ELECCION.regionMayus}>Región: {ELECCION.region}</option>
          </select>
          <select
            value={provinciaFiltro}
            onChange={(e) => {
              setProvinciaFiltro(e.target.value);
              setDistritoFiltro('');
            }}
          >
            <option value="">Todas las provincias</option>
            {geo.map((p) => (
              <option key={p.nombre} value={p.nombre}>
                {p.nombre}
              </option>
            ))}
          </select>
          <select value={distritoFiltro} onChange={(e) => setDistritoFiltro(e.target.value)} disabled={!provinciaFiltro}>
            <option value="">Todos los distritos</option>
            {distritosDisponibles.map((d) => (
              <option key={d.nombre} value={d.nombre}>
                {d.nombre}
              </option>
            ))}
          </select>
        </div>

        {!hayFiltro && <div className="vacio">Escribe al menos 2 caracteres, o elige una provincia/distrito, para ver mesas.</div>}
        {hayFiltro && mesas && mesas.length === 0 && <div className="vacio">Sin resultados para los filtros elegidos.</div>}

        {hayFiltro && mesas && mesas.length > 0 && (
          <table className="tabla tabla-tarjetas">
            <thead>
              <tr>
                <th>Mesa</th>
                <th>Local / Distrito</th>
                <th>Personero</th>
                <th>Electores</th>
                <th>Avance</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {pagMesas.visibles.map((m) => (
                <tr key={m.id}>
                  <td className="celda-titulo">
                    <strong>
                      <span className="solo-movil">Mesa </span>
                      {m.codigo}
                    </strong>
                  </td>
                  <td data-label="Local">
                    <div>
                      {m.localVotacion}
                      <div className="subtexto">
                        {m.distrito}, {m.provincia}
                      </div>
                    </div>
                  </td>
                  <td data-label="Personero">{m.personeroNombre ?? '—'}</td>
                  <td data-label="Electores">{m.electores}</td>
                  <td data-label="Avance">
                    {m.actasRegistradas} de {m.actasEsperadas} actas
                  </td>
                  <td className="celda-acciones">
                    <button className="btn pequeno" onClick={() => abrirMesa(m)}>
                      {m.actasRegistradas >= m.actasEsperadas ? 'Ver' : 'Llenar'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {hayFiltro && <Paginador {...pagMesas} />}
      </div>
      )}

      {mesaSeleccionada && !columnaActiva && (
        <div className="modal-fondo" onClick={cerrarMesa}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Mesa {mesaSeleccionada.codigo}</h3>
                <p>
                  {mesaSeleccionada.localVotacion} · {mesaSeleccionada.distrito}
                </p>
              </div>
              <button onClick={cerrarMesa}>
                <IconClose />
              </button>
            </div>
            {!cedula && <p className="subtexto">Cargando…</p>}
            {cedula &&
              cedula.columnas.map((col) => (
                <div key={col.cargo} className={`cargo-card estado-${col.estado}`}>
                  <div>
                    <div className="titulo">{tituloCorto(col.cargo)}</div>
                    <div className="subtitulo">{col.titulo}</div>
                    <span className={`badge-estado ${col.estado}`} style={{ display: 'inline-block', marginTop: 6 }}>
                      {ESTADO_LABEL[col.estado]}
                    </span>
                  </div>
                  <button className="btn pequeno" onClick={() => setColumnaActiva(col)}>
                    {col.estado === 'SIN_REGISTRAR' ? 'Llenar acta' : 'Ver acta'}
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}

      {mesaSeleccionada && cedula && columnaActiva && columnaYaEnviada && (
        <ModalDetalleActa
          resumen={{
            mesaId: cedula.mesaId,
            mesaCodigo: cedula.mesaCodigo,
            cargo: columnaActiva.cargo,
            localVotacion: cedula.localVotacion,
            distrito: cedula.distrito,
            personeroNombre: mesaSeleccionada.personeroNombre ?? '—',
            estado: columnaActiva.estado as 'ENVIADA',
            electoresHabiles: cedula.electoresHabiles,
          }}
          onCerrar={() => setColumnaActiva(null)}
          onValidada={() => alGuardar('Acta marcada como validada.')}
        />
      )}

      {mesaSeleccionada && cedula && columnaActiva && !columnaYaEnviada && (
        <FormularioActa
          mesa={mesaSeleccionada}
          cedula={cedula}
          columna={columnaActiva}
          personeros={personeros}
          lecturaInicial={lecturaInicial}
          lectorDisponible={lectorDisponible}
          onCancelar={() => {
            setColumnaActiva(null);
            setLecturaInicial(null);
          }}
          onGuardado={() => alGuardar(`Acta de ${tituloCorto(columnaActiva.cargo)} de la mesa ${cedula.mesaCodigo} registrada.`)}
        />
      )}
    </div>
  );
}

function FormularioActa({
  mesa,
  cedula,
  columna,
  personeros,
  lecturaInicial,
  lectorDisponible,
  onCancelar,
  onGuardado,
}: {
  mesa: MesaFila;
  cedula: CedulaMesaDTO;
  columna: ColumnaCedulaDTO;
  personeros: UsuarioDTO[];
  lecturaInicial: { foto: string; lectura: LecturaActaDTO } | null;
  lectorDisponible: boolean;
  onCancelar: () => void;
  onGuardado: () => void;
}) {
  const { usuario } = useAuth();
  const [votos, setVotos] = useState<Record<string, string>>({});
  const [blanco, setBlanco] = useState('');
  const [nulo, setNulo] = useState('');
  const [impugnado, setImpugnado] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [foto, setFoto] = useState<string | null>(null);
  const [comprimiendo, setComprimiendo] = useState(false);
  // El coordinador solo puede registrar a nombre de sus propios personeros: si la mesa
  // es de otro equipo, el acta queda a su nombre.
  const [titularId, setTitularId] = useState(
    usuario?.rol === 'COORDINADOR' && !personeros.some((p) => p.id === mesa.personeroId) ? '' : (mesa.personeroId ?? ''),
  );
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [totalActa, setTotalActa] = useState('');
  const [leyendo, setLeyendo] = useState(false);
  const [leidaPorIA, setLeidaPorIA] = useState(false);
  const [avisosIA, setAvisosIA] = useState<string[]>([]);
  const [revisado, setRevisado] = useState(false);

  const numero = (s: string) => Math.max(0, parseInt(s, 10) || 0);
  const soloDigitos = (v: string) => v.replace(/\D/g, '').slice(0, 5);
  const validos = useMemo(() => Object.values(votos).reduce((a, b) => a + numero(b), 0), [votos]);
  const totalEmitidos = validos + numero(blanco) + numero(nulo) + numero(impugnado);
  const excede = totalEmitidos > cedula.electoresHabiles;
  const difiereDelActa = totalActa !== '' && numero(totalActa) !== totalEmitidos;
  const quedaraObservada = excede || difiereDelActa;
  const aTexto = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));

  function aplicarLectura(l: LecturaActaDTO) {
    const nuevos: Record<string, string> = {};
    for (const lista of columna.listas) nuevos[lista.id] = aTexto(l.votosPorLista[lista.id]);
    setVotos(nuevos);
    setBlanco(aTexto(l.blanco));
    setNulo(aTexto(l.nulo));
    setImpugnado(aTexto(l.impugnado));
    setTotalActa(aTexto(l.totalEmitidos));
    setAvisosIA(l.avisos);
    setLeidaPorIA(true);
    setRevisado(false);
  }

  useEffect(() => {
    if (lecturaInicial) {
      setFoto(lecturaInicial.foto);
      aplicarLectura(lecturaInicial.lectura);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lecturaInicial]);

  async function elegirFoto(e: React.ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    if (!archivo) return;
    setComprimiendo(true);
    setError(null);
    let comprimida: string;
    try {
      comprimida = await comprimirImagen(archivo);
      setFoto(comprimida);
    } catch {
      setError('No se pudo leer la imagen seleccionada');
      return;
    } finally {
      setComprimiendo(false);
    }
    if (!lectorDisponible) return;
    setLeyendo(true);
    try {
      const l = await apiFetch<LecturaActaDTO>('/api/actas/leer', {
        method: 'POST',
        body: JSON.stringify({ fotoBase64: comprimida, mesaId: cedula.mesaId, cargo: columna.cargo }),
      });
      aplicarLectura(l);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo leer la foto con IA. Digita los datos a mano.');
    } finally {
      setLeyendo(false);
    }
  }

  async function guardar() {
    setError(null);
    setGuardando(true);
    try {
      const resultados: ResultadoInput[] = [
        ...columna.listas.map((l) => ({ listaCandidaturaId: l.id, tipo: 'VOTO_LISTA' as const, votos: numero(votos[l.id] ?? '') })),
        { listaCandidaturaId: null, tipo: 'BLANCO' as const, votos: numero(blanco) },
        { listaCandidaturaId: null, tipo: 'NULO' as const, votos: numero(nulo) },
        { listaCandidaturaId: null, tipo: 'IMPUGNADO' as const, votos: numero(impugnado) },
      ];
      const input: ActaSyncInput = {
        clienteId: crypto.randomUUID(),
        mesaId: cedula.mesaId,
        cargo: columna.cargo,
        resultados,
        observaciones: observaciones || undefined,
        fotoBase64: foto ?? undefined,
        digitadaEn: new Date().toISOString(),
        personeroId: titularId || undefined,
        totalEmitidosActa: totalActa !== '' ? numero(totalActa) : undefined,
        leidaPorIA: leidaPorIA || undefined,
      };
      await apiFetch<ActaSyncResult>('/api/actas/sync', { method: 'POST', body: JSON.stringify(input) });
      onGuardado();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'No se pudo registrar el acta (¿sin conexión?)');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="modal-fondo">
      <div className="modal ancho" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>Mesa {cedula.mesaCodigo}</h3>
            <p>
              {cedula.localVotacion} · {cedula.distrito}
            </p>
          </div>
          <button onClick={onCancelar}>
            <IconClose />
          </button>
        </div>

        <div className="banner-cargo-admin">{columna.titulo}</div>

        {error && <div className="mensaje error">{error}</div>}

        {leyendo && <div className="mensaje info">Leyendo el acta con IA…</div>}
        {leidaPorIA && (
          <div className="alerta-revisar">
            <strong>Revisa los números antes de registrar</strong>
            <span>La IA llenó el formulario con la foto. Compara cada casilla con la imagen y corrige lo que haga falta.</span>
            {avisosIA.length > 0 && (
              <ul>
                {avisosIA.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="form-row">
          <label>Registrar a nombre de</label>
          <select value={titularId} onChange={(e) => setTitularId(e.target.value)}>
            <option value="">{usuario?.nombre} (yo)</option>
            {personeros.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre} — DNI {p.dni}
                {p.id === mesa.personeroId ? ' (asignado a esta mesa)' : ''}
              </option>
            ))}
          </select>
        </div>

        <table className="tabla tabla-votos">
          <thead>
            <tr>
              <th>Organización</th>
              <th style={{ textAlign: 'right' }}>Votos</th>
            </tr>
          </thead>
          <tbody>
            {columna.listas.map((lista, i) => (
              <tr key={lista.id}>
                <td>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {lista.simboloUrl && (
                      <img src={lista.simboloUrl} alt="" className="simbolo-fila" onError={(e) => (e.currentTarget.style.display = 'none')} />
                    )}
                    {lista.organizacion}
                  </div>
                </td>
                <td style={{ textAlign: 'right' }}>
                  <input
                    className="caja-votos-admin"
                    inputMode="numeric"
                    placeholder="0"
                    autoFocus={i === 0}
                    value={votos[lista.id] ?? ''}
                    onChange={(e) => setVotos((prev) => ({ ...prev, [lista.id]: soloDigitos(e.target.value) }))}
                  />
                </td>
              </tr>
            ))}
            {[
              ['En blanco', blanco, setBlanco],
              ['Nulos', nulo, setNulo],
              ['Impugnados', impugnado, setImpugnado],
            ].map(([etiqueta, valor, set]) => (
              <tr key={etiqueta as string}>
                <td>{etiqueta as string}</td>
                <td style={{ textAlign: 'right' }}>
                  <input
                    className="caja-votos-admin"
                    inputMode="numeric"
                    placeholder="0"
                    value={valor as string}
                    onChange={(e) => (set as (v: string) => void)(soloDigitos(e.target.value))}
                  />
                </td>
              </tr>
            ))}
            <tr>
              <td>Total de votos emitidos (escrito en el acta)</td>
              <td style={{ textAlign: 'right' }}>
                <input className="caja-votos-admin" inputMode="numeric" placeholder="—" value={totalActa} onChange={(e) => setTotalActa(soloDigitos(e.target.value))} />
              </td>
            </tr>
            <tr className="fila-total-acta">
              <td>
                <strong>Total</strong> <span className="subtexto">({validos} válidos)</span>
              </td>
              <td style={{ textAlign: 'right', color: excede ? 'var(--color-error)' : undefined }}>
                <strong>
                  {totalEmitidos} de {cedula.electoresHabiles} hábiles
                </strong>
              </td>
            </tr>
          </tbody>
        </table>
        {quedaraObservada && (
          <div className="mensaje error" style={{ marginTop: 10 }}>
            {difiereDelActa
              ? `La suma (${totalEmitidos}) no coincide con el total escrito en el acta (${numero(totalActa)}).`
              : `La suma (${totalEmitidos}) supera a los ${cedula.electoresHabiles} electores hábiles.`}{' '}
            Si el acta dice eso, regístrala igual: quedará como OBSERVADA.
          </div>
        )}

        <div className="form-grid" style={{ marginTop: 14 }}>
          <div className="form-row">
            <label>{lectorDisponible ? 'Foto del acta física (la IA la lee y llena los votos)' : 'Foto del acta física (opcional)'}</label>
            <button type="button" className="btn secundario" onClick={() => fileRef.current?.click()} disabled={comprimiendo || leyendo}>
              <IconCamera /> {comprimiendo ? 'Comprimiendo…' : leyendo ? 'Leyendo…' : foto ? 'Cambiar foto' : lectorDisponible ? 'Subir foto y leer con IA' : 'Subir foto'}
            </button>
            <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={elegirFoto} />
            {foto && <img src={foto} alt="Foto del acta" className="previa-foto-admin" />}
          </div>
          <div className="form-row">
            <label>Observaciones (opcional)</label>
            <textarea value={observaciones} onChange={(e) => setObservaciones(e.target.value)} rows={4} className="textarea-admin" />
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn secundario" onClick={onCancelar}>
            Cancelar
          </button>
          {leidaPorIA && (
            <label className="check-revisado">
              <input type="checkbox" checked={revisado} onChange={(e) => setRevisado(e.target.checked)} />
              Revisé los números con el acta
            </label>
          )}
          <button className="btn" onClick={guardar} disabled={guardando || comprimiendo || leyendo || (leidaPorIA && !revisado)}>
            {guardando ? 'Registrando…' : quedaraObservada ? 'Registrar como observada' : 'Registrar acta'}
          </button>
        </div>
      </div>
    </div>
  );
}
