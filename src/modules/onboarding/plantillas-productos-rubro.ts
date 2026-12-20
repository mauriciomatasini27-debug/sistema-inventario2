export const VERSION_PLANTILLAS_PRODUCTOS_RUBRO = "v2";

export interface PlantillaItemRubro {
  readonly nombre: string;
  readonly ean?: string;
  readonly sector: string;
  readonly controlaVencimiento: boolean;
  readonly porPeso?: boolean;
}

export interface PlantillaProductosRubro {
  readonly productos: string[];
  readonly items: readonly PlantillaItemRubro[];
}

function crearPlantilla(items: readonly PlantillaItemRubro[]): PlantillaProductosRubro {
  return {
    items,
    productos: items.map((i) => i.nombre),
  };
}

export const PLANTILLAS_PRODUCTOS_RUBRO: Record<string, PlantillaProductosRubro> = {
  kiosco: crearPlantilla([
    { nombre: "Villavicencio Agua Mineral Natural 500 ml", ean: "7790315000446", sector: "bebidas", controlaVencimiento: true },
    { nombre: "Coca-Cola Sabor Original 500 ml", ean: "7790895000782", sector: "bebidas", controlaVencimiento: true },
    { nombre: "Coca-Cola Sabor Original 2.25 l", ean: "7790895000997", sector: "bebidas", controlaVencimiento: true },
    { nombre: "Sprite Lima-Limón 500 ml", ean: "7790895000829", sector: "bebidas", controlaVencimiento: true },
    { nombre: "Pepsi Cola 500 ml", ean: "7791813888406", sector: "bebidas", controlaVencimiento: true },
    { nombre: "Speed Unlimited Energy Drink 473 ml", ean: "7798119220183", sector: "bebidas", controlaVencimiento: true },
    { nombre: "Monster Energy Ultra 473 ml", ean: "7798422620021", sector: "bebidas", controlaVencimiento: true },
    { nombre: "Quilmes Clásica 1 l", ean: "7792798007387", sector: "bebidas", controlaVencimiento: true },
    { nombre: "Guaymallén Alfajor Dulce de Leche 38 g", ean: "77980229", sector: "golosinas", controlaVencimiento: true },
    { nombre: "Jorgito Alfajorcitos Blancos 160 g (6 u)", ean: "7790957000033", sector: "golosinas", controlaVencimiento: true },
    { nombre: "Aguila Minitorta Coco 70.5 g", ean: "7790040133600", sector: "golosinas", controlaVencimiento: true },
    { nombre: "Oreo Galletitas Original 117 g", ean: "7622300864934", sector: "kiosco", controlaVencimiento: true },
    { nombre: "Pepitos Galletitas con Chips 119 g", ean: "7622201808662", sector: "kiosco", controlaVencimiento: true },
    { nombre: "Don Satur Bizcochos Dulces 200 g", ean: "7795735000335", sector: "panificados", controlaVencimiento: true },
    { nombre: "Lay's Papas Fritas Clásicas 94 g", ean: "7790310984031", sector: "snacks", controlaVencimiento: true },
    { nombre: "Bon o Bon Clásicos 105 g", ean: "7790580119164", sector: "golosinas", controlaVencimiento: true },
    { nombre: "Beldent Infinit Menta 26.6 g", ean: "7622201457334", sector: "golosinas", controlaVencimiento: true },
    { nombre: "Duracell Pila Alcalina AA Optimum x 4 un", ean: "0041333041339", sector: "bazar", controlaVencimiento: false },
  ]),
  almacen: crearPlantilla([
    { nombre: "Taragüi Yerba Mate 1 kg", ean: "7790387110159", sector: "infusiones", controlaVencimiento: true },
    { nombre: "Playadito Yerba Mate con Palo 500 g", ean: "7793704000911", sector: "infusiones", controlaVencimiento: true },
    { nombre: "Ledesma Azúcar Clásica 1 kg", ean: "7792540260138", sector: "almacen", controlaVencimiento: true },
    { nombre: "Blancaflor Harina Leudante 1 kg", ean: "7790070507228", sector: "almacen", controlaVencimiento: true },
    { nombre: "Matarazzo Fideos Tallarín 400 g", ean: "7790070320445", sector: "almacen", controlaVencimiento: true },
    { nombre: "Lucchetti Fideos Tirabuzón 500 g", ean: "7790070318329", sector: "almacen", controlaVencimiento: true },
    { nombre: "Natura Aceite de Girasol 900 ml", ean: "7790272001005", sector: "almacen", controlaVencimiento: true },
    { nombre: "Arcor Puré de Tomate 520 g", ean: "7790580221904", sector: "almacen", controlaVencimiento: true },
    { nombre: "Celusal Sal Fina 250 g", ean: "77956262", sector: "almacen", controlaVencimiento: false },
    { nombre: "Nescafé Dolca Original 100 g", ean: "8445291082199", sector: "infusiones", controlaVencimiento: true },
    { nombre: "La Serenísima Leche Larga Vida Clásica 1 l", ean: "7790742335500", sector: "lacteos", controlaVencimiento: true },
    { nombre: "Bimbo Pan de Molde Blanco Familiar 400 g", ean: "7793890261233", sector: "panificados", controlaVencimiento: true },
    { nombre: "Express Galletitas de Agua 240 g", ean: "7794600007813", sector: "panificados", controlaVencimiento: true },
    { nombre: "Coca-Cola Sabor Original 2.25 l", ean: "7790895000997", sector: "bebidas", controlaVencimiento: true },
    { nombre: "Fernet Branca 750 ml", ean: "7790290001193", sector: "bebidas", controlaVencimiento: false },
    { nombre: "Ayudín Lavandina Doble Rendimiento Multisuperficies 1 l", ean: "7793253000448", sector: "limpieza", controlaVencimiento: true },
    { nombre: "Magistral Detergente Limón Multiuso 300 cc", ean: "7500435170178", sector: "limpieza", controlaVencimiento: false },
    { nombre: "Skip Jabón en Polvo Baja Espuma 800 g", ean: "7791290785793", sector: "limpieza", controlaVencimiento: false },
    { nombre: "Elite Papel Higiénico Hoja Simple 90 m x 4 rollos", ean: "7790250021919", sector: "higiene", controlaVencimiento: false },
    { nombre: "Colgate Crema Dental Total 12 Professional Clean 140 g", ean: "7793100111822", sector: "higiene", controlaVencimiento: true },
  ]),
  despensa: crearPlantilla([
    { nombre: "Taragüi Yerba Mate 1 kg", ean: "7790387110159", sector: "infusiones", controlaVencimiento: true },
    { nombre: "Rosamonte Yerba Mate Especial 500 g", ean: "7790411000029", sector: "infusiones", controlaVencimiento: true },
    { nombre: "Ledesma Azúcar Clásica 1 kg", ean: "7792540260138", sector: "almacen", controlaVencimiento: true },
    { nombre: "Pureza Harina Integral 1 kg", ean: "7792180002563", sector: "almacen", controlaVencimiento: true },
    { nombre: "Lucchetti Fideos Tirabuzón 500 g", ean: "7790070318329", sector: "almacen", controlaVencimiento: true },
    { nombre: "Natura Aceite de Girasol 900 ml", ean: "7790272001005", sector: "almacen", controlaVencimiento: true },
    { nombre: "Arcor Puré de Tomate 520 g", ean: "7790580221904", sector: "almacen", controlaVencimiento: true },
    { nombre: "La Campagnola Salsa Pomarola 340 g", ean: "7790580133146", sector: "almacen", controlaVencimiento: true },
    { nombre: "La Serenísima Leche Larga Vida Clásica 1 l", ean: "7790742335500", sector: "lacteos", controlaVencimiento: true },
    { nombre: "La Serenísima Manteca Calidad Extra 200 g", ean: "7790742345806", sector: "lacteos", controlaVencimiento: true },
    { nombre: "La Serenísima Dulce de Leche Clásico 400 g", ean: "7790742625304", sector: "lacteos", controlaVencimiento: true },
    { nombre: "CasanCrem Clásico 290 g", ean: "7791337061361", sector: "lacteos", controlaVencimiento: true },
    { nombre: "Fargo Pan Lacteado 590 g", ean: "7793890001105", sector: "panificados", controlaVencimiento: true },
    { nombre: "Express Galletitas de Agua 240 g", ean: "7794600007813", sector: "panificados", controlaVencimiento: true },
    { nombre: "Quaker Avena Tradicional 550 g", ean: "7792170555413", sector: "panificados", controlaVencimiento: true },
    { nombre: "Nesquik Cacao en Polvo 800 g", ean: "7790430093408", sector: "panificados", controlaVencimiento: true },
    { nombre: "Coca-Cola Sabor Original 2.25 l", ean: "7790895000997", sector: "bebidas", controlaVencimiento: true },
    { nombre: "Ayudín Lavandina Doble Rendimiento Multisuperficies 1 l", ean: "7793253000448", sector: "limpieza", controlaVencimiento: true },
  ]),
  libreria: crearPlantilla([
    { nombre: "BIC Cristal Bolígrafo Colores Fashion x 4 un", ean: "0070330200487", sector: "libreria", controlaVencimiento: false },
    { nombre: "Rivadavia Repuesto Escolar 480 Hojas Rayado c/Lata", ean: "7792216000273", sector: "libreria", controlaVencimiento: false },
    { nombre: "Rivadavia Cuaderno ABC Rayado 19x24 50 Hojas Lila", ean: "7792216050681", sector: "libreria", controlaVencimiento: false },
    { nombre: "Éxito Cuaderno Rayado Forrado Azul N°3 48 Hojas", ean: "7791762001048", sector: "libreria", controlaVencimiento: false },
    { nombre: "Plasticola Adhesivo Vinílico Blanco 237 g", ean: "7790400926996", sector: "libreria", controlaVencimiento: false },
    { nombre: "Voligoma Adhesivo Sintético Transparente 30 cc", ean: "7790400005974", sector: "libreria", controlaVencimiento: false },
    { nombre: "Duracell Pila Alcalina AA Optimum x 4 un", ean: "0041333041339", sector: "bazar", controlaVencimiento: false },
    { nombre: "Duracell Pila Alcalina AA Optimum 1.5V x 2 un", ean: "0041333041315", sector: "bazar", controlaVencimiento: false },
    { nombre: "Duracell Pila Alcalina AAA x 6 un", ean: "0796520338050", sector: "bazar", controlaVencimiento: false },
    { nombre: "Energizer Pila Alcalina AA Max Plus x 4 un", ean: "8888021201819", sector: "bazar", controlaVencimiento: false },
    { nombre: "Energizer Pila Alcalina AAA Max x 8 un", ean: "7702087506125", sector: "bazar", controlaVencimiento: false },
  ]),
  otro: crearPlantilla([]),
};

export function plantilla_productos_rubro(rubro: string): PlantillaProductosRubro {
  return PLANTILLAS_PRODUCTOS_RUBRO[rubro] ?? PLANTILLAS_PRODUCTOS_RUBRO["otro"]!;
}

export function skuPlantilla(nombre: string): string {
  const base = nombre
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return `PLT-${base}`;
}

export function skuItemPlantilla(item: PlantillaItemRubro): string {
  const ean = item.ean?.trim().toUpperCase();
  return ean ? ean : skuPlantilla(item.nombre);
}
