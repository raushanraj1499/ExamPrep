# Neural networks — revision notes

## How learning works
A neural network learns by comparing predictions with target values, computing a loss, and updating its weights to reduce that loss. Backpropagation applies the chain rule to compute gradients. Gradient descent subtracts a learning-rate-scaled gradient from each weight.

The learning rate controls the size of each update. A learning rate that is too large can make optimization unstable. A learning rate that is too small can make training slow.

## Vanishing gradients
During backpropagation, gradients are multiplied across successive layers or time steps. When many of those factors are small, the resulting gradients can become very small. Earlier layers then receive weak learning signals and update slowly. This is called the vanishing gradient problem.

Sigmoid activations have derivatives bounded above by 0.25. Repeated multiplication by small derivatives can contribute to vanishing gradients. ReLU has a derivative of one for positive inputs, which can help gradients propagate along active paths. ReLU does not guarantee that every network will train successfully.

## Recurrent networks and LSTMs
A recurrent neural network maintains a hidden state across time steps. Standard recurrent networks can struggle to learn dependencies over long sequences because gradients may vanish or explode during backpropagation through time.

Long short-term memory networks, or LSTMs, use a cell state and gates to control information flow. The forget gate controls how much of the previous cell state to retain. The input gate controls how much candidate information to add. The output gate controls how much of the cell state contributes to the hidden state.

The additive cell-state update creates a path that can preserve gradient information across time steps. This helps LSTMs learn long-term dependencies and reduces vanishing-gradient difficulties. It does not guarantee the complete elimination of vanishing gradients in all settings.

## Overfitting
Overfitting occurs when a model fits training examples closely but generalizes poorly to unseen examples. Signs include decreasing training loss while validation loss begins to rise.

Regularization, additional training data, and early stopping can reduce overfitting. Dropout randomly disables selected activations during training. Early stopping ends training when validation performance stops improving.

## Scope of these notes
These notes do not provide exact LSTM parameter-count formulas, transformer attention equations, GPU benchmark results, or medical information.

