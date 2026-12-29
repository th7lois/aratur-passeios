import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getFirestore,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

/* Encapsula os dados e eventos para evitar variáveis globais desnecessárias. */
(function () {
  "use strict";

  /* Revelação da marca na primeira abertura da página durante a sessão. */
  var openingScreen = document.getElementById("opening-screen");
  var openingSkip = document.getElementById("opening-skip");
  var openingTimer = null;
  var openingReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function concluirAbertura() {
    if (!openingScreen || openingScreen.hidden) return;
    window.clearTimeout(openingTimer);
    openingScreen.classList.add("is-leaving");
    openingScreen.setAttribute("aria-hidden", "true");
    document.body.classList.remove("opening-active");
    try {
      window.sessionStorage.setItem("aratur-opening-v1", "seen");
    } catch (erro) {
      // A abertura continua funcionando mesmo com armazenamento bloqueado.
    }
    window.setTimeout(function () {
      openingScreen.hidden = true;
    }, 850);
  }

  var aberturaJaVista = false;
  try {
    aberturaJaVista = window.sessionStorage.getItem("aratur-opening-v1") === "seen";
  } catch (erro) {
    aberturaJaVista = false;
  }

  if (aberturaJaVista || openingReducedMotion) {
    openingScreen.hidden = true;
  } else {
    document.body.classList.add("opening-active");
    openingScreen.removeAttribute("aria-hidden");
    openingSkip.addEventListener("click", concluirAbertura);
    document.addEventListener("keydown", function (evento) {
      if (evento.key === "Escape") concluirAbertura();
    });
    openingTimer = window.setTimeout(concluirAbertura, 3000);
  }

  /* Número oficial com código do país e DDD, somente números. */
  var WHATSAPP_COMERCIAL = "5582993130912";
  var app = initializeApp(firebaseConfig);
  var auth = getAuth(app);
  var db = getFirestore(app);

  /* Reúne referências aos elementos usados pelas funcionalidades da página. */
  var experienceGrid = document.getElementById("experience-grid");
  var searchForm = document.getElementById("experience-search");
  var searchFeedback = document.getElementById("search-feedback");
  var bookingDialog = document.getElementById("booking-dialog");
  var bookingForm = document.getElementById("booking-form");
  var receiptDialog = document.getElementById("receipt-dialog");
  var storageWarning = document.getElementById("panel-feedback");
  var bookingStatus = document.getElementById("booking-status");
  var receiptStatus = document.getElementById("receipt-status");
  var dateInput = document.getElementById("booking-date");
  var timeInput = document.getElementById("booking-time");

  timeInput.addEventListener("input", function () {
    var digitos = timeInput.value.replace(/\D/g, "").slice(0, 4);
    timeInput.value = digitos.length > 2
      ? digitos.slice(0, 2) + ":" + digitos.slice(2)
      : digitos;
  });

  var passeios = [];
  var passeioSelecionado = null;
  var detalhesEmExibicao = false;
  var reservaDoComprovante = null;
  var isAdmin = false;
  var unsubscribeTours = null;

  function exibirErro(elemento, mensagem, erro) {
    console.error(mensagem, erro);
    elemento.textContent = mensagem;
  }

  /* Converte valores inseridos por pessoas em texto seguro para a montagem da interface. */
  function escaparHtml(valor) {
    return String(valor == null ? "" : valor).replace(/[&<>"']/g, function (caractere) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      }[caractere];
    });
  }

  /* Exibe preços em reais no padrão brasileiro. */
  function formatarMoeda(valor) {
    return Number(valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }

  function obterDataLocalISO() {
    var hoje = new Date();
    var ano = hoje.getFullYear();
    var mes = String(hoje.getMonth() + 1).padStart(2, "0");
    var dia = String(hoje.getDate()).padStart(2, "0");
    return ano + "-" + mes + "-" + dia;
  }

  function formatarDataBR(valor) {
    var partes = String(valor || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return partes ? partes[3] + "/" + partes[2] + "/" + partes[1] : String(valor || "");
  }

  /* Cria identificadores únicos para novos passeios. */
  function criarId(prefixo) {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return prefixo + "-" + window.crypto.randomUUID();
    }
    return prefixo + "-" + Date.now() + "-" + Math.floor(Math.random() * 1000000);
  }

  function carregarImagem(arquivo) {
    return new Promise(function (resolver, rejeitar) {
      if (typeof window.createImageBitmap === "function") {
        window.createImageBitmap(arquivo).then(resolver, rejeitar);
        return;
      }
      var url = URL.createObjectURL(arquivo);
      var imagem = new Image();
      imagem.onload = function () {
        URL.revokeObjectURL(url);
        resolver(imagem);
      };
      imagem.onerror = function () {
        URL.revokeObjectURL(url);
        rejeitar(new Error("O navegador não conseguiu abrir uma das imagens."));
      };
      imagem.src = url;
    });
  }

  function blobComoDataUrl(blob) {
    return new Promise(function (resolver, rejeitar) {
      var leitor = new FileReader();
      leitor.addEventListener("load", function () {
        if (typeof leitor.result !== "string") {
          rejeitar(new Error("Não foi possível preparar a imagem para salvar."));
          return;
        }
        resolver(leitor.result);
      });
      leitor.addEventListener("error", function () {
        rejeitar(leitor.error || new Error("Não foi possível ler a imagem."));
      });
      leitor.readAsDataURL(blob);
    });
  }

  async function comprimirImagem(arquivo, limiteCaracteres) {
    var imagem = await carregarImagem(arquivo);
    var larguraOriginal = imagem.width || imagem.naturalWidth;
    var alturaOriginal = imagem.height || imagem.naturalHeight;
    if (!larguraOriginal || !alturaOriginal) {
      throw new Error("Uma das imagens selecionadas não pôde ser decodificada.");
    }
    var escala = Math.min(1, 1920 / Math.max(larguraOriginal, alturaOriginal));
    var canvas = document.createElement("canvas");
    var contexto = canvas.getContext("2d");
    if (!contexto || typeof canvas.toBlob !== "function") {
      throw new Error("Este navegador não oferece suporte à compactação de imagens.");
    }
    var qualidade = 0.86;
    try {
      for (var tentativa = 0; tentativa < 40; tentativa++) {
        canvas.width = Math.max(1, Math.round(larguraOriginal * escala));
        canvas.height = Math.max(1, Math.round(alturaOriginal * escala));
        contexto.drawImage(imagem, 0, 0, canvas.width, canvas.height);
        var blob = await new Promise(function (resolver) {
          canvas.toBlob(resolver, "image/webp", qualidade);
        });
        if (!blob) throw new Error("Não foi possível compactar uma das imagens.");
        var tamanhoDataUrl = ("data:" + blob.type + ";base64,").length + Math.ceil(blob.size / 3) * 4;
        if (tamanhoDataUrl <= limiteCaracteres) {
          return await blobComoDataUrl(blob);
        }
        if (qualidade > 0.46) {
          qualidade = Math.max(0.46, qualidade - 0.1);
        } else {
          escala *= 0.8;
          qualidade = 0.86;
        }
      }
      throw new Error("Não foi possível compactar uma imagem o suficiente para salvar o passeio.");
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      if (typeof imagem.close === "function") imagem.close();
    }
  }

  /* Traduz o nome das categorias para os textos exibidos nos cartões. */
  function nomeCategoria(categoria) {
    var categorias = {
      mar: "Mar e piscinas naturais",
      aventura: "Aventura",
      cultura: "Cultura e natureza"
    };
    return categorias[categoria] || "Experiência local";
  }

  function nomeDestino(destinoKey) {
    var destinos = {
      maragogi: "Maragogi",
      japaratinga: "Japaratinga",
      "sao-miguel": "São Miguel dos Milagres",
      outros: "Outros"
    };
    return destinos[destinoKey] || "Destino não informado";
  }

  function modoPreco(passeio) {
    if (!passeio) return "person";
    if (passeio.priceMode === "consult") return "consult";
    if (passeio.priceMode === "complete") return "complete";
    return "person";
  }

  function rotuloPreco(passeio) {
    var modo = modoPreco(passeio);
    if (modo === "complete") return "preço completo";
    if (modo === "consult") return "valor a consultar";
    return "por pessoa";
  }

  function capacidadePasseio(passeio) {
    var capacidade = Number(passeio && passeio.capacity);
    return Number.isInteger(capacidade) && capacidade >= 1 && capacidade <= 30 ? capacidade : 30;
  }

  /* Define uma imagem padrão caso um passeio cadastrado não tenha fotografia própria. */
  function imagemDoPasseio(passeio) {
    return passeio.image || (Array.isArray(passeio.images) && passeio.images[0]) ||
      "https://images.unsplash.com/photo-1500375592092-40eb2168fd21?auto=format&fit=crop&w=900&q=85";
  }

  function imagensDoPasseio(passeio) {
    if (Array.isArray(passeio.images) && passeio.images.length) {
      return passeio.images.filter(function (imagem) { return typeof imagem === "string" && imagem; });
    }
    return [imagemDoPasseio(passeio)];
  }

  /* Monta o catálogo público usando os filtros escolhidos pelo visitante. */
  function renderizarPasseios(filtroDestino, filtroCategoria) {
    var destino = filtroDestino || "all";
    var categoria = filtroCategoria || "all";
    var filtrados = passeios.filter(function (passeio) {
      var correspondeDestino = destino === "all" || passeio.destinationKey === destino;
      var correspondeCategoria = categoria === "all" || passeio.category === categoria;
      return correspondeDestino && correspondeCategoria;
    });
    experienceGrid.innerHTML = filtrados.map(function (passeio) {
      var descriptionId = "experience-description-" + passeio.id;
      var precoExibido = modoPreco(passeio) === "consult"
        ? "<strong>Valor a consultar</strong><span>com a equipe</span>"
        : "<strong>" + formatarMoeda(passeio.price) + "</strong><span>" + escaparHtml(rotuloPreco(passeio)) + "</span>";
      return '<article class="experience-card" data-action="details" data-id="' + escaparHtml(passeio.id) + '">' +
        '<div class="experience-photo"><img src="' + escaparHtml(imagemDoPasseio(passeio)) + '" alt="' + escaparHtml(passeio.imageAlt || passeio.name) + '" loading="lazy">' +
        '<span class="experience-tag">' + escaparHtml(nomeCategoria(passeio.category)) + '</span></div>' +
        '<div class="experience-copy"><h3>' + escaparHtml(passeio.name) + '</h3>' +
        '<div class="experience-description-wrap"><p class="experience-description" id="' + escaparHtml(descriptionId) + '">' +
        escaparHtml(passeio.description) + '</p><button class="experience-description-toggle" type="button" data-action="toggle-description" aria-expanded="false" aria-controls="' +
        escaparHtml(descriptionId) + '" hidden>Ver mais</button></div>' +
        '<div class="experience-meta"><span>' + escaparHtml(passeio.destination) + '</span><span>' + escaparHtml(passeio.duration || "Consulte a duração") + '</span></div>' +
        '<div class="experience-price">' + precoExibido + '</div>' +
        '<div class="card-actions"><button class="button button-secondary" type="button" data-action="details" data-id="' + escaparHtml(passeio.id) + '">Ver detalhes</button>' +
        '<button class="button" type="button" data-action="book" data-id="' + escaparHtml(passeio.id) + '">Reservar</button></div></div></article>';
    }).join("");

    experienceGrid.querySelectorAll(".experience-description-wrap").forEach(function (areaDescricao) {
      var descricao = areaDescricao.querySelector(".experience-description");
      var botaoDescricao = areaDescricao.querySelector(".experience-description-toggle");
      botaoDescricao.hidden = descricao.scrollHeight <= descricao.clientHeight + 1;
    });

    document.getElementById("catalog-count").textContent = filtrados.length + (filtrados.length === 1 ? " experiência" : " experiências");
    document.getElementById("empty-results").hidden = filtrados.length > 0;
  }

  /* Localiza um passeio pelo identificador sem depender da posição no catálogo. */
  function encontrarPasseio(id) {
    return passeios.find(function (passeio) { return passeio.id === id; });
  }

  /* Atualiza o resumo do preço e do sinal estimado ao alterar a quantidade de pessoas. */
  function atualizarResumoPreco() {
    if (!passeioSelecionado) return;
    if (modoPreco(passeioSelecionado) === "consult") {
      document.getElementById("price-summary").innerHTML =
        "<strong>Valor a consultar com a equipe</strong><br>O total e o sinal serão informados na confirmação.";
      return;
    }
    var quantidade = Math.max(1, Number(document.getElementById("booking-guests").value) || 1);
    var completo = modoPreco(passeioSelecionado) === "complete";
    var total = completo ? Number(passeioSelecionado.price) : Number(passeioSelecionado.price) * quantidade;
    var sinal = total * 0.3;
    var linhaPreco = completo
      ? "Preço completo: " + escaparHtml(formatarMoeda(passeioSelecionado.price))
      : "Valor por pessoa: " + escaparHtml(formatarMoeda(passeioSelecionado.price));
    var linhaTotal = completo
      ? "Total estimado: "
      : "Total estimado para " + quantidade + (quantidade === 1 ? " pessoa: " : " pessoas: ");
    document.getElementById("price-summary").innerHTML =
      linhaPreco + "<br>" +
      linhaTotal + "<strong>" + escaparHtml(formatarMoeda(total)) + "</strong><br>" +
      "Sinal estimado de 30%: <strong>" + escaparHtml(formatarMoeda(sinal)) + "</strong>";
  }

  /* Abre o formulário, preenchendo os detalhes e limitando datas anteriores a hoje. */
  function abrirReserva(passeio, mostrarDetalhes) {
    passeioSelecionado = passeio;
    detalhesEmExibicao = mostrarDetalhes;
    bookingDialog.dataset.details = mostrarDetalhes ? "true" : "false";
    dateInput.min = obterDataLocalISO();
    document.getElementById("booking-tour-id").value = passeio.id;
    document.getElementById("dialog-title").textContent = mostrarDetalhes ? passeio.name : "Reserve sua experiência";
    document.getElementById("dialog-eyebrow").textContent = mostrarDetalhes ? "Detalhes do passeio" : "Solicitação de reserva";
    var resumoDialogo = modoPreco(passeio) === "consult"
      ? "Valor a consultar"
      : formatarMoeda(passeio.price) + " " + rotuloPreco(passeio);
    document.getElementById("dialog-tour").textContent = passeio.destination + " · " +
      (passeio.duration || "duração a confirmar") + " · " + resumoDialogo;

    var detalhes = document.getElementById("dialog-tour-details");
    var fatos = document.getElementById("dialog-tour-facts");
    detalhes.hidden = !mostrarDetalhes;
    fatos.hidden = !mostrarDetalhes;
    var imagemDetalhes = document.getElementById("dialog-tour-image");
    var galeria = imagensDoPasseio(passeio);
    var indiceImagemAtual = 0;
    var miniaturas = document.getElementById("dialog-gallery-thumbnails");
    function selecionarImagem(indice, forcar) {
      var novoIndice = Math.max(0, Math.min(indice, galeria.length - 1));
      if (!forcar && novoIndice === indiceImagemAtual) {
        miniaturas.querySelectorAll("button").forEach(function (miniatura, posicao) {
          miniatura.classList.toggle("active", posicao === novoIndice);
          miniatura.setAttribute("aria-current", posicao === novoIndice ? "true" : "false");
        });
        return;
      }
      indiceImagemAtual = novoIndice;
      imagemDetalhes.alt = passeio.imageAlt || passeio.name;
      imagemDetalhes.classList.add("is-changing");
      var carregada = new Image();
      carregada.onload = function () {
        imagemDetalhes.src = galeria[indiceImagemAtual];
        window.requestAnimationFrame(function () {
          imagemDetalhes.classList.remove("is-changing");
        });
      };
      carregada.onerror = function () {
        imagemDetalhes.src = galeria[indiceImagemAtual];
        imagemDetalhes.classList.remove("is-changing");
      };
      carregada.src = galeria[indiceImagemAtual];
      miniaturas.querySelectorAll("button").forEach(function (miniatura, posicao) {
        miniatura.classList.toggle("active", posicao === indiceImagemAtual);
        miniatura.setAttribute("aria-current", posicao === indiceImagemAtual ? "true" : "false");
      });
    }
    miniaturas.innerHTML = galeria.map(function (imagem, indice) {
      return '<button type="button" data-image-index="' + indice + '" aria-label="Mostrar imagem ' + (indice + 1) + ' de ' + galeria.length +
        '"><img src="' + escaparHtml(imagem) + '" alt=""></button>';
    }).join("");
    selecionarImagem(0, true);
    var botaoAnterior = document.getElementById("dialog-gallery-prev");
    var botaoProximo = document.getElementById("dialog-gallery-next");
    var variasImagens = galeria.length > 1;
    botaoAnterior.hidden = !variasImagens;
    botaoProximo.hidden = !variasImagens;
    botaoAnterior.onclick = function () {
      selecionarImagem(indiceImagemAtual === 0 ? galeria.length - 1 : indiceImagemAtual - 1);
    };
    botaoProximo.onclick = function () {
      selecionarImagem(indiceImagemAtual === galeria.length - 1 ? 0 : indiceImagemAtual + 1);
    };
    miniaturas.onclick = function (evento) {
      var miniatura = evento.target.closest("button[data-image-index]");
      if (miniatura) selecionarImagem(Number(miniatura.dataset.imageIndex));
    };
    var toqueInicialX = 0;
    var areaGaleria = document.querySelector(".dialog-gallery-main");
    areaGaleria.ontouchstart = function (evento) {
      toqueInicialX = evento.changedTouches[0].clientX;
    };
    areaGaleria.ontouchend = function (evento) {
      if (galeria.length < 2) return;
      var diferenca = evento.changedTouches[0].clientX - toqueInicialX;
      if (Math.abs(diferenca) < 45) return;
      if (diferenca < 0) {
        selecionarImagem(indiceImagemAtual === galeria.length - 1 ? 0 : indiceImagemAtual + 1);
      } else {
        selecionarImagem(indiceImagemAtual === 0 ? galeria.length - 1 : indiceImagemAtual - 1);
      }
    };
    document.getElementById("dialog-gallery-expand").onclick = function () {
      var lightbox = document.getElementById("image-lightbox");
      var preview = document.getElementById("image-lightbox-preview");
      preview.src = galeria[indiceImagemAtual];
      preview.alt = passeio.imageAlt || passeio.name;
      lightbox.showModal();
    };
    document.getElementById("dialog-tour-description").textContent = passeio.description;
    document.getElementById("dialog-tour-destination").textContent = passeio.destination || "Destino a confirmar";
    document.getElementById("dialog-tour-duration").textContent = passeio.duration || "Consulte a duração";
    document.getElementById("dialog-tour-category").textContent = nomeCategoria(passeio.category);
    var capacidade = capacidadePasseio(passeio);
    document.getElementById("dialog-tour-capacity").textContent =
      capacidade + (capacidade === 1 ? " pessoa" : " pessoas");
    var modo = modoPreco(passeio);
    document.querySelector(".dialog-fact-price span").textContent =
      modo === "complete" ? "Preço completo" : modo === "consult" ? "Preço" : "Valor por pessoa";
    document.getElementById("dialog-tour-price").textContent =
      modo === "consult" ? "A consultar" : formatarMoeda(passeio.price);
    var servicosInclusos = normalizarServicosInclusos(passeio.includedServices);
    var areaServicos = document.getElementById("dialog-tour-included-services");
    var listaServicos = document.getElementById("dialog-tour-included-list");
    areaServicos.hidden = !mostrarDetalhes || servicosInclusos.length === 0;
    listaServicos.innerHTML = servicosInclusos.map(function (servico) {
      return "<li>" + escaparHtml(servico) + "</li>";
    }).join("");

    var camposFormulario = document.querySelectorAll("#booking-form .form-grid input, #booking-form .form-grid textarea");
    camposFormulario.forEach(function (campo) {
      campo.disabled = mostrarDetalhes;
    });
    document.querySelector(".form-grid").hidden = mostrarDetalhes;
    document.getElementById("price-summary").hidden = mostrarDetalhes;
    document.querySelector(".form-hint").hidden = mostrarDetalhes;
    document.querySelector(".dialog-submit").textContent =
      mostrarDetalhes ? "Reservar este passeio" : "Enviar solicitação";
    var campoPessoas = document.getElementById("booking-guests");
    campoPessoas.max = String(capacidade);
    document.getElementById("booking-guests-label").textContent = "Quantidade de pessoas (máx. " + capacidade + ")";
    campoPessoas.value = "1";
    document.getElementById("booking-status").textContent = "";
    atualizarResumoPreco();
    if (!bookingDialog.open) {
      bookingDialog.showModal();
    }
  }

  /* Apresenta um recibo da solicitação sem sugerir que houve pagamento confirmado. */
  function mostrarComprovante(reserva) {
    reservaDoComprovante = reserva;
    var valoresReserva = reserva.priceMode === "consult"
      ? "<strong>Valor:</strong> a consultar com a equipe<br><strong>Sinal:</strong> a confirmar pela equipe<br>"
      : "<strong>Valor total estimado:</strong> " + escaparHtml(formatarMoeda(reserva.total)) + "<br>" +
        "<strong>Sinal estimado (30%):</strong> " + escaparHtml(formatarMoeda(reserva.deposit)) + "<br>";
    document.getElementById("receipt-content").innerHTML =
      "<strong>Cliente:</strong> " + escaparHtml(reserva.customerName) + "<br>" +
      "<strong>WhatsApp:</strong> " + escaparHtml(reserva.customerPhone) + "<br>" +
      "<strong>Passeio:</strong> " + escaparHtml(reserva.tourName) + "<br>" +
      "<strong>Data desejada:</strong> " + escaparHtml(formatarDataBR(reserva.date)) + "<br>" +
      "<strong>Horário desejado:</strong> " + escaparHtml(reserva.time) + "<br>" +
      "<strong>Participantes:</strong> " + escaparHtml(reserva.guests) + "<br>" +
      (reserva.pickupLocation ? "<strong>Local de saída:</strong> " + escaparHtml(reserva.pickupLocation) + "<br>" : "") +
      (reserva.notes ? "<strong>Observações:</strong> " + escaparHtml(reserva.notes) + "<br>" : "") +
      valoresReserva +
      "<strong>Situação:</strong> solicitação aguardando confirmação";
    document.getElementById("receipt-status").textContent = "";
    receiptDialog.showModal();
  }

  function linkWhatsApp(telefone, mensagem) {
    var numero = String(telefone || WHATSAPP_COMERCIAL).replace(/\D/g, "");
    if (!numero) {
      throw new Error("O número de WhatsApp comercial não está configurado.");
    }
    return "https://wa.me/" + numero + "?text=" + encodeURIComponent(mensagem);
  }

  function mensagemDaReserva(reserva) {
    var resumoValores = reserva.priceMode === "consult"
      ? "\nValor: a consultar com a equipe" +
        "\nSinal: a confirmar pela equipe" +
        "\nData desejada: " + formatarDataBR(reserva.date) +
        "\nHorário desejado: " + reserva.time +
        "\nPessoas: " + reserva.guests
      : "\n" + reserva.priceLabel + ": " + formatarMoeda(reserva.tourPrice) +
        "\nData desejada: " + formatarDataBR(reserva.date) +
        "\nHorário desejado: " + reserva.time +
        "\nPessoas: " + reserva.guests +
        "\nTotal estimado: " + formatarMoeda(reserva.total) +
        "\nSinal estimado (30%): " + formatarMoeda(reserva.deposit);
    return "Solicitação de reserva - Aratur Ecoturismo" +
      "\nCliente: " + reserva.customerName +
      "\nWhatsApp: " + reserva.customerPhone +
      "\nPasseio: " + reserva.tourName +
      "\nDestino: " + reserva.tourDestination +
      "\nDetalhes do passeio: " + reserva.tourDescription +
      "\nDuração: " + reserva.tourDuration +
      (reserva.pickupLocation ? "\nLocal de saída: " + reserva.pickupLocation : "") +
      (reserva.notes ? "\nObservações: " + reserva.notes : "") +
      resumoValores +
      "\nAguardando confirmação da equipe.";
  }

  /* Aplica destino e categoria; o botão também conduz o visitante até os resultados. */
  function aplicarFiltros(rolarParaResultados) {
    renderizarPasseios(document.getElementById("destination-select").value, document.getElementById("category-select").value);
    var quantidade = document.querySelectorAll(".experience-card").length;
    searchFeedback.textContent = quantidade === 1
      ? "1 experiência encontrada. Confira a opção abaixo."
      : quantidade + " experiências encontradas. Confira as opções abaixo.";
    if (rolarParaResultados) {
      document.getElementById("passeios").scrollIntoView({ behavior: "smooth" });
    }
  }

  /* Atualiza os resultados imediatamente ao mudar qualquer seleção da barra. */
  ["destination-select", "category-select"].forEach(function (id) {
    document.getElementById(id).addEventListener("change", function () {
      aplicarFiltros(false);
    });
  });

  /* Mantém o botão de busca como ação para avançar até os cartões filtrados. */
  searchForm.addEventListener("submit", function (evento) {
    evento.preventDefault();
    aplicarFiltros(true);
  });

  /* Trata os botões dos cartões para mostrar detalhes ou iniciar uma solicitação de reserva. */
  experienceGrid.addEventListener("click", function (evento) {
    var botao = evento.target.closest("button[data-action]");
    if (botao) {
      if (botao.dataset.action === "toggle-description") {
        var textoDescricao = botao.closest(".experience-description-wrap").querySelector(".experience-description");
        var expandido = botao.getAttribute("aria-expanded") === "true";
        textoDescricao.classList.toggle("is-expanded", !expandido);
        botao.setAttribute("aria-expanded", String(!expandido));
        botao.textContent = expandido ? "Ver mais" : "Ver menos";
        return;
      }
      var passeioBotao = encontrarPasseio(botao.dataset.id);
      if (passeioBotao) abrirReserva(passeioBotao, botao.dataset.action === "details");
      return;
    }

    var card = evento.target.closest(".experience-card");
    if (card) {
      var passeioCard = encontrarPasseio(card.dataset.id);
      if (passeioCard) abrirReserva(passeioCard, true);
    }
  });

  /* Recalcula preço total e sinal sempre que a quantidade muda. */
  document.getElementById("booking-guests").addEventListener("input", atualizarResumoPreco);

  /* Registra a solicitação no Firestore e prepara seu comprovante. */
  bookingForm.addEventListener("submit", async function (evento) {
    evento.preventDefault();
    if (detalhesEmExibicao) {
      abrirReserva(passeioSelecionado, false);
      return;
    }
    var botaoEnvio = bookingForm.querySelector('button[type="submit"]');
    var ultimoEnvio = Number(sessionStorage.getItem("aratur-last-booking-at") || 0);
    if (Date.now() - ultimoEnvio < 15000) {
      bookingStatus.textContent = "Aguarde alguns segundos antes de enviar outra solicitação.";
      return;
    }
    var passeio = encontrarPasseio(document.getElementById("booking-tour-id").value);
    var quantidade = Number(document.getElementById("booking-guests").value);
    var nomeCliente = document.getElementById("customer-name").value.trim();
    var telefoneCliente = document.getElementById("customer-phone").value.trim();
    var dataDesejada = dateInput.value;
    var horarioDesejado = timeInput.value;
    var localSaida = document.getElementById("pickup-location").value.trim();
    var observacoes = document.getElementById("booking-notes").value.trim();
    var dataHoje = obterDataLocalISO();
    var capacidade = capacidadePasseio(passeio);
    if (!nomeCliente || !telefoneCliente || !passeio || !Number.isInteger(quantidade) || quantidade < 1 ||
        quantidade > capacidade || !dataDesejada || dataDesejada < dataHoje ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(horarioDesejado)) {
      bookingStatus.textContent = "Preencha seus dados de contato, informe uma data e horário válidos e escolha de 1 a " +
        capacidade + " " + (capacidade === 1 ? "pessoa." : "pessoas.");
      return;
    }

    var modo = modoPreco(passeio);
    var completo = modo === "complete";
    var consultar = modo === "consult";
    var total = consultar ? 0 : (completo ? Number(passeio.price) : Number(passeio.price) * quantidade);
    var reserva = {
      customerName: nomeCliente,
      customerPhone: telefoneCliente,
      tourId: passeio.id,
      tourName: passeio.name,
      tourDestination: passeio.destination,
      tourDescription: passeio.description,
      tourDuration: passeio.duration || "Duração a confirmar",
      tourPrice: consultar ? 0 : Number(passeio.price),
      priceMode: modo,
      priceLabel: consultar ? "Valor a consultar" : (completo ? "Preço completo" : "Valor por pessoa"),
      date: dataDesejada,
      dateTimestamp: Timestamp.fromDate(new Date(dataDesejada + "T23:59:59")),
      time: horarioDesejado,
      guests: quantidade,
      pickupLocation: localSaida,
      notes: observacoes,
      total: total,
      deposit: consultar ? 0 : total * 0.3,
      status: "Aguardando confirmação",
      createdAt: new Date().toISOString()
    };

    var janelaWhatsApp = window.open("about:blank", "_blank");
    if (janelaWhatsApp) janelaWhatsApp.opener = null;

    botaoEnvio.disabled = true;
    botaoEnvio.textContent = "Enviando...";
    bookingStatus.textContent = "Registrando solicitação...";
    try {
      await addDoc(collection(db, "bookings"), {
        customerName: reserva.customerName,
        customerPhone: reserva.customerPhone,
        tourId: reserva.tourId,
        tourName: reserva.tourName,
        date: reserva.date,
        dateTimestamp: reserva.dateTimestamp,
        time: reserva.time,
        guests: reserva.guests,
        pickupLocation: reserva.pickupLocation,
        notes: reserva.notes,
        total: reserva.total,
        deposit: reserva.deposit,
        status: reserva.status,
        createdAt: serverTimestamp()
      });
      sessionStorage.setItem("aratur-last-booking-at", String(Date.now()));
    } catch (erro) {
      if (janelaWhatsApp && !janelaWhatsApp.closed) janelaWhatsApp.close();
      exibirErro(bookingStatus, "Não foi possível enviar a solicitação. Verifique sua conexão e as regras do Firestore.", erro);
      botaoEnvio.disabled = false;
      botaoEnvio.textContent = "Enviar solicitação";
      return;
    }

    botaoEnvio.disabled = false;
    botaoEnvio.textContent = "Enviar solicitação";
    bookingStatus.textContent = "";
    var link = linkWhatsApp(WHATSAPP_COMERCIAL, mensagemDaReserva(reserva));
    if (janelaWhatsApp && !janelaWhatsApp.closed) {
      janelaWhatsApp.location.href = link;
    } else {
      window.location.href = link;
    }

    bookingForm.reset();
    bookingDialog.close();
    mostrarComprovante(reserva);
  });

  /* Fecha janelas pelos botões próprios e também ao clicar fora do cartão modal. */
  document.getElementById("close-dialog").addEventListener("click", function () { bookingDialog.close(); });
  document.getElementById("close-receipt").addEventListener("click", function () { receiptDialog.close(); });
  var imageLightbox = document.getElementById("image-lightbox");
  document.getElementById("close-image-lightbox").addEventListener("click", function () { imageLightbox.close(); });
  imageLightbox.addEventListener("click", function (evento) {
    if (evento.target === imageLightbox) imageLightbox.close();
  });
  [bookingDialog, receiptDialog].forEach(function (dialogo) {
    dialogo.addEventListener("click", function (evento) {
      if (evento.target === dialogo) dialogo.close();
    });
  });

  /* Compartilha no WhatsApp o resumo completo da solicitação. */
  document.getElementById("share-receipt").addEventListener("click", function () {
    if (!reservaDoComprovante) return;
    window.open(linkWhatsApp(WHATSAPP_COMERCIAL, mensagemDaReserva(reservaDoComprovante)), "_blank", "noopener,noreferrer");
  });

  /* Alterna as abas do painel e preserva o estado acessível dos controles. */
  document.querySelectorAll(".tab-button").forEach(function (botao) {
    botao.addEventListener("click", function () {
      document.querySelectorAll(".tab-button").forEach(function (outro) {
        var selecionado = outro === botao;
        outro.classList.toggle("active", selecionado);
        outro.setAttribute("aria-selected", String(selecionado));
      });
      document.querySelectorAll(".panel-content").forEach(function (painel) {
        painel.hidden = painel.id !== botao.getAttribute("aria-controls");
      });
    });
  });


  /* Prepara campos de passeio para cadastro e edição no painel administrativo. */
  var tourForm = document.getElementById("tour-form");
  var tourIdInput = document.getElementById("tour-id");
  var cancelTourEdit = document.getElementById("cancel-tour-edit");
  var includedServicesContainer = document.getElementById("tour-included-services");
  var tourImageManager = document.getElementById("tour-image-manager");
  var imagensEditadas = [];

  function renderizarImagensEditadas() {
    tourImageManager.hidden = !imagensEditadas.length;
    tourImageManager.innerHTML = imagensEditadas.map(function (imagem, indice) {
      return '<div class="tour-image-item"><img src="' + escaparHtml(imagem) + '" alt="Foto atual ' + (indice + 1) +
        '"><button class="included-service-remove" type="button" data-image-index="' + indice +
        '" aria-label="Remover foto ' + (indice + 1) + '">Remover foto</button></div>';
    }).join("");
  }

  tourImageManager.addEventListener("click", function (evento) {
    var botao = evento.target.closest("button[data-image-index]");
    if (!botao) return;
    imagensEditadas.splice(Number(botao.dataset.imageIndex), 1);
    renderizarImagensEditadas();
  });

  function normalizarServicosInclusos(valor) {
    if (!Array.isArray(valor)) return [];
    var vistos = {};
    return valor.map(function (servico) {
      return typeof servico === "string" ? servico.trim() : "";
    }).filter(function (servico) {
      if (!servico || vistos[servico.toLowerCase()]) return false;
      vistos[servico.toLowerCase()] = true;
      return true;
    });
  }

  function adicionarCampoServicoIncluso(valor) {
    var linha = document.createElement("div");
    linha.className = "included-service-row";
    var campo = document.createElement("input");
    campo.type = "text";
    campo.className = "included-service-input";
    campo.maxLength = 120;
    campo.placeholder = "Ex.: Transporte, guia e equipamento";
    campo.value = valor || "";
    var remover = document.createElement("button");
    remover.type = "button";
    remover.className = "included-service-remove";
    remover.setAttribute("aria-label", "Remover serviço incluso");
    remover.textContent = "Remover";
    remover.addEventListener("click", function () {
      linha.remove();
    });
    linha.appendChild(campo);
    linha.appendChild(remover);
    includedServicesContainer.appendChild(linha);
  }

  document.getElementById("add-included-service").addEventListener("click", function () {
    adicionarCampoServicoIncluso("");
  });

  function atualizarCampoPrecoPasseio() {
    var modo = document.getElementById("tour-price-mode").value;
    var campoPreco = document.getElementById("tour-price");
    var consultar = modo === "consult";
    campoPreco.disabled = consultar;
    campoPreco.required = !consultar;
    campoPreco.closest("label").hidden = consultar;
  }

  document.getElementById("tour-price-mode").addEventListener("change", atualizarCampoPrecoPasseio);

  function limparFormularioPasseio() {
    tourForm.reset();
    tourIdInput.value = "";
    document.getElementById("tour-price-mode").value = "person";
    atualizarCampoPrecoPasseio();
    document.getElementById("tour-capacity").value = "30";
    document.getElementById("tour-duration").value = "Consulte a duração";
    document.getElementById("tour-image").value = "";
    document.getElementById("tour-image-alt").value = "";
    imagensEditadas = [];
    renderizarImagensEditadas();
    includedServicesContainer.innerHTML = "";
    adicionarCampoServicoIncluso("");
    document.getElementById("tour-form-title").textContent = "Cadastrar passeio";
    cancelTourEdit.hidden = true;
  }

  limparFormularioPasseio();

  /* Salva passeios novos ou atualiza os registros no catálogo compartilhado. */
  var saveTourButton = tourForm.querySelector('button[type="submit"]');
  async function salvarPasseio() {
    var id = tourIdInput.value;
    var existente = id ? encontrarPasseio(id) : null;
    if (!existente && !id) id = criarId("passeio");
    var destinoKey = document.getElementById("tour-destination").value;
    var destino = nomeDestino(destinoKey);
    var capacidade = Number(document.getElementById("tour-capacity").value);
    if (!destinoKey) {
      exibirErro(storageWarning, "Selecione um destino.", new Error("Destino não selecionado"));
      return;
    }
    if (!Number.isInteger(capacidade) || capacidade < 1 || capacidade > 30) {
      exibirErro(storageWarning, "Informe uma capacidade entre 1 e 30 pessoas.", new Error("Capacidade do passeio inválida"));
      return;
    }
    var arquivosImagem = Array.from(document.getElementById("tour-image").files || []);
    var imagensExistentes = [];
    if (existente) {
      imagensExistentes = imagensEditadas.slice();
    }
    if (arquivosImagem.length > 3) {
      exibirErro(storageWarning, "Selecione no máximo 3 imagens por vez.", new Error("Quantidade de imagens excedida"));
      return;
    }
    if (imagensExistentes.length + arquivosImagem.length > 3) {
      exibirErro(storageWarning, "O passeio pode ter no máximo 3 imagens.", new Error("Limite de imagens excedido"));
      return;
    }
    for (var indiceArquivo = 0; indiceArquivo < arquivosImagem.length; indiceArquivo++) {
      var arquivoImagem = arquivosImagem[indiceArquivo];
      if (arquivoImagem.type.indexOf("image/") !== 0) {
        exibirErro(storageWarning, "Selecione apenas arquivos de imagem válidos.", new Error("Formato de imagem inválido"));
        return;
      }
    }
    var candidatosImagem = [];
    try {
      for (var indiceExistenteImagem = 0; indiceExistenteImagem < imagensExistentes.length; indiceExistenteImagem++) {
        var imagemExistente = imagensExistentes[indiceExistenteImagem];
        if (imagemExistente.indexOf("data:image/") === 0) {
          var respostaImagem = await fetch(imagemExistente);
          if (!respostaImagem.ok) throw new Error("Não foi possível migrar uma imagem existente.");
          candidatosImagem.push({ arquivo: await respostaImagem.blob() });
        } else {
          candidatosImagem.push({ url: imagemExistente });
        }
      }
      for (var indiceNova = 0; indiceNova < arquivosImagem.length; indiceNova++) {
        candidatosImagem.push({ arquivo: arquivosImagem[indiceNova] });
      }
    } catch (erro) {
      exibirErro(storageWarning, "Não foi possível preparar as imagens para salvar.", erro);
      return;
    }
    var limiteTotalImagens = 700000;
    var caracteresFixos = candidatosImagem.reduce(function (total, candidato) {
      return total + (candidato.url ? candidato.url.length : 0);
    }, 0);
    var imagensParaComprimir = candidatosImagem.filter(function (candidato) { return candidato.arquivo; });
    var caracteresRestantes = limiteTotalImagens - caracteresFixos;
    if (caracteresRestantes < 0) {
      exibirErro(storageWarning, "Os endereços das imagens existentes são grandes demais para salvar este passeio.", new Error("Limite de dados do Firestore excedido"));
      return;
    }
    var imagens = [];
    var indiceParaComprimir = 0;
    try {
      for (var indiceCandidato = 0; indiceCandidato < candidatosImagem.length; indiceCandidato++) {
        var candidato = candidatosImagem[indiceCandidato];
        if (candidato.url) {
          imagens.push(candidato.url);
          continue;
        }
        var imagensRestantes = imagensParaComprimir.length - indiceParaComprimir;
        var limiteImagem = Math.floor(caracteresRestantes / imagensRestantes);
        var imagemCompactada = await comprimirImagem(candidato.arquivo, limiteImagem);
        imagens.push(imagemCompactada);
        caracteresRestantes -= imagemCompactada.length;
        indiceParaComprimir++;
      }
    } catch (erro) {
      exibirErro(storageWarning, "Não foi possível compactar as imagens para salvar o passeio.", erro);
      return;
    }
    var imagemUrl = "";
    var servicosInclusos = normalizarServicosInclusos(
      Array.from(includedServicesContainer.querySelectorAll(".included-service-input")).map(function (campo) {
        return campo.value;
      })
    );
    var modoPrecoCadastro = document.getElementById("tour-price-mode").value;
    var consultarPreco = modoPrecoCadastro === "consult";
    var valorPreco = consultarPreco ? 0 : Number(document.getElementById("tour-price").value);
    var passeio = {
      id: id,
      name: document.getElementById("tour-name").value.trim(),
      destination: destino,
      destinationKey: destinoKey,
      category: document.getElementById("tour-category").value,
      price: valorPreco,
      priceMode: consultarPreco ? "consult" : (modoPrecoCadastro === "complete" ? "complete" : "person"),
      capacity: capacidade,
      description: document.getElementById("tour-description").value.trim(),
      duration: document.getElementById("tour-duration").value.trim(),
      image: imagemUrl,
      images: imagens,
      imageAlt: document.getElementById("tour-image-alt").value.trim(),
      includedServices: servicosInclusos
    };
    if (!passeio.name || !passeio.destination || !passeio.description ||
        !passeio.duration || (!consultarPreco && (!Number.isFinite(passeio.price) || passeio.price < 1))) {
      exibirErro(storageWarning, "Preencha todos os campos obrigatórios corretamente.", new Error("Dados do passeio incompletos"));
      return;
    }

    try {
      await setDoc(doc(db, "tours", passeio.id), {
        name: passeio.name,
        destination: passeio.destination,
        destinationKey: passeio.destinationKey,
        category: passeio.category,
        price: passeio.price,
        priceMode: passeio.priceMode,
        capacity: passeio.capacity,
        description: passeio.description,
        duration: passeio.duration,
        image: passeio.image,
        images: passeio.images,
        imageAlt: passeio.imageAlt,
        includedServices: passeio.includedServices
      });
    } catch (erro) {
      var codigoFirestore = erro && erro.code ? " (" + erro.code + ")" : "";
      exibirErro(storageWarning, "Não foi possível salvar o passeio" + codigoFirestore + ". Verifique o acesso do administrador e as regras do Firestore.", erro);
      return;
    }
    var indiceExistente = passeios.findIndex(function (item) { return item.id === passeio.id; });
    if (indiceExistente === -1) {
      passeios.push(passeio);
    } else {
      passeios[indiceExistente] = passeio;
    }
    renderizarTudo();
    storageWarning.textContent = existente
      ? "Passeio atualizado com sucesso."
      : "Passeio cadastrado com sucesso.";
    limparFormularioPasseio();
  }

  tourForm.addEventListener("submit", async function (evento) {
    evento.preventDefault();
    if (saveTourButton.disabled) return;
    saveTourButton.disabled = true;
    saveTourButton.textContent = "Salvando...";
    storageWarning.textContent = "Salvando passeio...";
    try {
      await salvarPasseio();
    } finally {
      saveTourButton.disabled = false;
      saveTourButton.textContent = "Salvar passeio";
    }
  });

  /* Cancela o modo de edição e devolve o formulário ao estado inicial. */
  cancelTourEdit.addEventListener("click", limparFormularioPasseio);

  /* Abre um formulário limpo ao solicitar o cadastro de outro passeio. */
  document.getElementById("new-tour-button").addEventListener("click", function () {
    limparFormularioPasseio();
    tourForm.scrollIntoView({ behavior: "smooth", block: "center" });
    document.getElementById("tour-name").focus();
  });

  /* Lista, edita ou exclui os passeios cadastrados pela administração. */
  function renderizarPasseiosGerenciados() {
    var area = document.getElementById("managed-tours");
    area.innerHTML = passeios.map(function (passeio) {
      var precoGerenciado = modoPreco(passeio) === "consult"
        ? "Valor a consultar"
        : formatarMoeda(passeio.price) + " · " + rotuloPreco(passeio);
      return '<div class="managed-tour"><div><strong>' + escaparHtml(passeio.name) + '</strong><span>' +
        escaparHtml(passeio.destination) + " · " + escaparHtml(nomeCategoria(passeio.category)) + " · " + escaparHtml(precoGerenciado) +
        " · Até " + capacidadePasseio(passeio) + " pessoas" +
        '</span></div><div><button class="table-action" type="button" data-action="edit-tour" data-id="' + escaparHtml(passeio.id) + '">Editar</button>' +
        '<button class="table-action danger" type="button" data-action="delete-tour" data-id="' + escaparHtml(passeio.id) + '">Excluir</button></div></div>';
    }).join("");
  }

  document.getElementById("managed-tours").addEventListener("click", async function (evento) {
    var botao = evento.target.closest("button[data-action]");
    if (!botao) return;
    var passeio = encontrarPasseio(botao.dataset.id);
    if (!passeio) return;

    if (botao.dataset.action === "edit-tour") {
      tourIdInput.value = passeio.id;
      document.getElementById("tour-name").value = passeio.name;
      document.getElementById("tour-destination").value = passeio.destinationKey || "";
      document.getElementById("tour-category").value = passeio.category;
      document.getElementById("tour-price").value = passeio.price;
      document.getElementById("tour-price-mode").value = modoPreco(passeio);
      atualizarCampoPrecoPasseio();
      document.getElementById("tour-capacity").value = String(capacidadePasseio(passeio));
      document.getElementById("tour-description").value = passeio.description;
      document.getElementById("tour-duration").value = passeio.duration || "Consulte a duração";
      document.getElementById("tour-image-alt").value = passeio.imageAlt || "";
      imagensEditadas = Array.isArray(passeio.images) && passeio.images.length
        ? passeio.images.filter(function (imagem) { return typeof imagem === "string" && imagem; })
        : passeio.image ? [passeio.image] : [];
      renderizarImagensEditadas();
      includedServicesContainer.innerHTML = "";
      var servicosInclusos = normalizarServicosInclusos(passeio.includedServices);
      if (!servicosInclusos.length) {
        adicionarCampoServicoIncluso("");
      } else {
        servicosInclusos.forEach(adicionarCampoServicoIncluso);
      }
      document.getElementById("tour-form-title").textContent = "Editar passeio";
      cancelTourEdit.hidden = false;
      tourForm.scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (botao.dataset.action === "delete-tour") {
      if (!window.confirm("Deseja excluir o passeio \"" + passeio.name + "\" do catálogo compartilhado?")) return;
      try {
        await deleteDoc(doc(db, "tours", passeio.id));
      } catch (erro) {
        exibirErro(storageWarning, "Não foi possível excluir o passeio. Verifique as permissões do administrador.", erro);
        return;
      }
      storageWarning.textContent = "Passeio excluído com sucesso.";
    }
  });

  /* Mantém catálogo público e lista administrativa sincronizados na tela. */
  function renderizarTudo() {
    var destino = document.getElementById("destination-select").value;
    var categoria = document.getElementById("category-select").value;
    renderizarPasseios(destino, categoria);
    renderizarPasseiosGerenciados();
  }

  /* Abre o painel para administradores autenticados ou solicita o login. */
  var ownerLoginDialog = document.getElementById("owner-login-dialog");
  var ownerLoginForm = document.getElementById("owner-login-form");
  var ownerEmailInput = document.getElementById("owner-email");
  var ownerAccessLinks = document.querySelectorAll("[data-owner-access]");
  ownerAccessLinks.forEach(function (link) {
    link.addEventListener("click", function (evento) {
      evento.preventDefault();
      if (isAdmin) {
        abrirPainel();
        return;
      }
      document.getElementById("owner-login-status").textContent = "";
      abrirLogin();
      ownerEmailInput.focus();
    });
  });

  /* Autentica a equipe usando Firebase Authentication. */
  ownerLoginForm.addEventListener("submit", async function (evento) {
    evento.preventDefault();
    var status = document.getElementById("owner-login-status");
    status.textContent = "Verificando acesso...";
    try {
      await signInWithEmailAndPassword(auth, ownerEmailInput.value.trim(), document.getElementById("owner-password").value);
    } catch (erro) {
      console.error("Falha na autenticação do administrador:", erro);
      status.textContent = erro.code === "auth/invalid-credential"
        ? "Email ou senha incorretos."
        : "Não foi possível entrar. Verifique a conexão e a configuração do Firebase.";
    }
  });

  /* Fecha a tela de login pelo botão ou ao clicar fora do formulário. */
  document.getElementById("close-owner-login").addEventListener("click", function () {
    ownerLoginDialog.close();
  });
  ownerLoginDialog.addEventListener("click", function (evento) {
    if (evento.target === ownerLoginDialog) ownerLoginDialog.close();
  });

  /* Oculta a área administrativa quando o proprietário retorna ao site. */
  document.getElementById("close-owner-area").addEventListener("click", function () {
    document.getElementById("painel").hidden = true;
    document.getElementById("inicio").scrollIntoView({ behavior: "smooth" });
    menuToggle.focus();
  });

  document.getElementById("sign-out").addEventListener("click", async function () {
    try {
      await signOut(auth);
      document.getElementById("painel").hidden = true;
      document.getElementById("inicio").scrollIntoView({ behavior: "smooth" });
    } catch (erro) {
      exibirErro(storageWarning, "Não foi possível encerrar a sessão. Tente novamente.", erro);
    }
  });

  /* Implementa a navegação recolhível e fecha o menu após a seleção de uma seção. */
  var menuToggle = document.querySelector(".menu-toggle");
  var navLinks = document.getElementById("nav-links");
  menuToggle.addEventListener("click", function () {
    var aberto = navLinks.classList.toggle("open");
    menuToggle.setAttribute("aria-expanded", String(aberto));
    menuToggle.setAttribute("aria-label", aberto ? "Fechar menu" : "Abrir menu");
    menuToggle.textContent = aberto ? "×" : "☰";
  });
  navLinks.querySelectorAll("a").forEach(function (link) {
    link.addEventListener("click", function () {
      navLinks.classList.remove("open");
      menuToggle.setAttribute("aria-expanded", "false");
      menuToggle.setAttribute("aria-label", "Abrir menu");
      menuToggle.textContent = "☰";
    });
  });

  function abrirPainel() {
    document.getElementById("painel").hidden = false;
    ownerLoginDialog.close();
    document.getElementById("painel").scrollIntoView({ behavior: "smooth" });
  }

  function abrirLogin() {
    if (!ownerLoginDialog.open) ownerLoginDialog.showModal();
  }

  function iniciarFirebase() {
    if (unsubscribeTours) unsubscribeTours();
    unsubscribeTours = onSnapshot(collection(db, "tours"), function (snapshot) {
      passeios = snapshot.docs.map(function (item) {
        return Object.assign({ id: item.id }, item.data());
      });
      document.getElementById("catalog-status").textContent = "";
      document.getElementById("firebase-connection-status").textContent = "Firebase conectado";
      renderizarTudo();
    }, function (erro) {
      var regrasPendentes = erro.code === "permission-denied";
      document.getElementById("firebase-connection-status").textContent =
        regrasPendentes ? "Publique as regras do Firestore" : "Falha na conexão Firebase";
      exibirErro(
        document.getElementById("catalog-status"),
        regrasPendentes
          ? "O Firebase respondeu, mas as regras do Firestore ainda não permitem a leitura do catálogo. Publique firestore.rules."
          : "Não foi possível carregar o catálogo do Firebase.",
        erro
      );
      renderizarTudo();
    });

    onAuthStateChanged(auth, async function (user) {
      if (!user) {
        isAdmin = false;
        document.getElementById("painel").hidden = true;
        renderizarTudo();
        return;
      }

      try {
        var admin = await getDoc(doc(db, "admins", user.uid));
        if (!admin.exists()) {
          await signOut(auth);
          document.getElementById("owner-login-status").textContent =
            "A conta autenticou, mas não encontrei admins/{UID desta conta} no projeto aratur-deaad. Confira se o ID do documento corresponde ao UID em Authentication > Users.";
          abrirLogin();
          return;
        }
        if (admin.data().active !== true) {
          await signOut(auth);
          document.getElementById("owner-login-status").textContent =
            "O documento do administrador existe, mas o campo active precisa ser booleano true (não texto).";
          abrirLogin();
          return;
        }
        isAdmin = true;
        abrirPainel();
        renderizarTudo();
      } catch (erro) {
        console.error("Não foi possível validar ou iniciar a sessão administrativa:", erro);
        document.getElementById("owner-login-status").textContent =
          "Não foi possível validar o acesso. Verifique as regras e a conexão do Firestore.";
        if (auth.currentUser) await signOut(auth);
        abrirLogin();
      }
    });
  }

  /* Inicializa o conteúdo dinâmico e os controles de navegação. */
  document.getElementById("booking-guests").value = "1";
  renderizarTudo();
  iniciarFirebase();
}());
