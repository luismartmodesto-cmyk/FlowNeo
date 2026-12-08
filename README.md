# FlowNeo

Extensão de produtividade para estudantes, feita com HTML, CSS e JavaScript. Substitui a nova guia do Chrome por uma busca com mecanismo selecionável, atalhos, IAs escolhidas pelo usuário e acesso a grupos de abas.

Na versão 0.5.3, a tela **Minhas abas** ganhou textos e ações mais legíveis, e o organizador trata listas de pastas ausentes em dados antigos. O menu do ícone também abre o painel de estudos diretamente quando outra extensão controla a nova guia.

## Instalar para teste

1. Abra `chrome://extensions` no Chrome do computador.
2. Ative **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e escolha esta pasta (`001.FlowNeo`).
4. Abra uma nova guia ou fixe o ícone do FlowNeo na barra do Chrome.

Se outra extensão estiver controlando a nova guia, use **Abrir painel de estudos** no menu do ícone do FlowNeo. O Chrome permite que apenas uma extensão controle a nova guia por vez.

Se o FlowNeo já estava carregado antes desta atualização, clique em **Recarregar** no cartão dele em `chrome://extensions` e abra outra guia com `Ctrl+T`.
Se uma página **Minhas abas** antiga estiver aberta, feche-a e abra-a novamente pela nova guia para carregar a versão atualizada.

## Usar

- Na nova guia, escolha **Google, Bing, DuckDuckGo ou Brave Search** e pesquise. A escolha fica salva neste perfil do Chrome. Esses são mecanismos de busca; o navegador continua sendo o Chrome.
- No menu do ícone, **Abrir painel de estudos** dá acesso direto à busca e aos atalhos; **Organizar abas salvas** abre os grupos.
- Abaixo da busca, use **YouTube**, **Imagens** ou **Reddit** para pesquisar o texto digitado diretamente nesses sites. Com o campo vazio, o botão abre a página inicial do site. Essas opções não alteram o mecanismo de busca padrão escolhido acima.
- Em **IAs para estudar**, abra um dos três serviços com um clique. Edite ou remova um link para escolher outra IA; são permitidos até três links. O acesso a cada serviço depende das regras dele.
- **Salvar abas** reúne sites de todas as janelas normais em um grupo, inclusive abas fixadas. Escolha entre salvar e fechar ou salvar sem fechar.
- Páginas do FlowNeo, janelas anônimas e páginas internas do navegador não são guardadas. Abas fixadas são guardadas, mas permanecem abertas ao escolher salvar e fechar. A extensão salva os endereços e títulos, não o conteúdo de formulários.
- Em **Minhas abas**, crie pastas e grupos personalizados. Grupos antigos aparecem em **Sem pasta**. Você pode renomear grupos, movê-los entre pastas e adicionar um site pelo endereço.
- Dentro de um grupo, use **Criar subgrupo** para montar uma missão com nome e objetivo opcional. Arraste sites para dentro do subgrupo ou use **Mover**, que também funciona com teclado e toque. Você também pode adicionar um endereço diretamente ao subgrupo. Solte no espaço abaixo dos subgrupos para devolver um site ao grupo principal.
- Ao adicionar um site ou atalho, você pode informar `exemplo.com` ou um endereço completo com `https://`.
- Use **Mover** para transferir um site para outro grupo, subgrupo ou criar um grupo novo durante a transferência. O grupo de origem permanece salvo mesmo se ficar vazio.
- **Nesta janela** abre os sites do subgrupo como um grupo de abas nativo no Chrome já aberto. **Nova janela** cria outra janela com o mesmo tipo de grupo. Os dois usam o nome da missão e a cor verde. **Restaurar tudo** também inclui os sites dos subgrupos, abrindo novas janelas.
- Pesquise grupos ou sites, abra uma aba ou restaure todas as janelas do grupo. O grupo continua salvo após a restauração.
- Grupos removidos vão para a **Lixeira**, onde podem ser recuperados ou excluídos definitivamente. Excluir uma pasta não apaga seus grupos: eles voltam para **Sem pasta**.
- Em **Personalizar**, escolha cores, imagem de fundo e exporte ou importe uma cópia em JSON. A cópia inclui grupos, pastas, lixeira, atalhos, IAs, mecanismo de busca e aparência. A importação substitui os dados atuais após confirmação.
- A cópia em JSON também inclui os subgrupos e seus sites. Dados salvos em versões anteriores continuam válidos.
- Os dados ficam neste perfil do Chrome. Exporte uma cópia antes de remover a extensão.

## Arquivos

- `manifest.json`: configuração Manifest V3 e permissões `tabs`, `tabGroups` e `storage`.
- `background.js`: salvamento, restauração e persistência dos dados.
- `newtab.html`, `newtab.js`, `styles.css`: painel da nova guia e busca.
- `tabs.html`, `tabs.js`, `tabs.css`: organizador de grupos, pastas e lixeira.
- `popup.html`, `popup.js`: menu do ícone da extensão.

Não há servidor, conta, dependências externas ou build. O atalho inicial aponta para a EduEstudos.

## Antes de considerar pronto

- Execute `node --test tests/background.test.js tests/newtab.test.js tests/tabs.test.js` para verificar as regras de salvamento, restauração, importação e busca.
- Recarregue a extensão em `chrome://extensions` e confira a nova guia e o menu do ícone em uma janela normal do Chrome, em tamanhos de tela diferentes.
- Teste **Salvar sem fechar** e **Salvar e fechar** com duas janelas, uma aba fixada, uma página do FlowNeo e uma aba comum. Confirme que só as abas comuns não fixadas são fechadas.
- Crie um grupo e um subgrupo, mova um site, abra o subgrupo nesta janela e em outra janela e confira os grupos nativos de abas.
- Exporte uma cópia, importe-a e confirme que grupos, pastas, atalhos e aparência voltam corretamente. Use dados de teste, pois a importação substitui os dados atuais.

Os 26 testes automatizados passaram novamente em 07/12/2026. No perfil descartável do Chrome, **Salvar sem fechar** guardou duas páginas de duas janelas e manteve ambas abertas; **Salvar e fechar** guardou as mesmas páginas e fechou as duas, ignorando as páginas internas e do FlowNeo. No teste com aba fixada, as duas páginas foram salvas, mas somente a aba comum foi fechada. Um subgrupo abriu como grupo nativo em outra janela. A cópia JSON foi exportada e importada: os dois grupos, o subgrupo e o tema original voltaram. Também foram conferidos o painel, o menu do ícone, a busca por imagens, a pesquisa de grupos e a abertura de um subgrupo na mesma janela. Após os ajustes de CSS, o painel foi conferido em 1366 px, 683 px e na simulação de 400 px; os cartões e seus controles permaneceram dentro da área visível. No organizador, o nome do subgrupo e o botão **Mover** foram conferidos em largura estreita. A revisão estática de segurança anterior não encontrou falhas graves confirmadas. Em outro perfil, uma extensão diferente controla a nova guia; o acesso pelo menu do FlowNeo foi conferido.
